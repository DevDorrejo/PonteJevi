package com.pontejevi.app;

import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.json.JSONObject;

public class MobileMessagingService extends FirebaseMessagingService {
    private static final String REPLY = "pj_reply";
    private static final String CHAT_CHANNEL = "pj_chat";
    private static final String BOOKING_CHANNEL = "pj_turnos";
    private static final int POST_ID = 1;
    static volatile boolean foreground;
    private static final String SESSION_WORK = "pj_mobile_push_session";

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        JSONObject state = MobilePushStorage.read(this, MobilePushStorage.INSTALLATION);
        Map<String, String> data = message.getData();
        String kind = value(data, "kind");
        String event = value(data, "eventId");
        String appointment = value(data, "appointmentId");
        String storeOrder = value(data, "storeOrderId");
        try {
            long expiresAt = Long.parseLong(value(data, "expiresAt"));
            UUID.fromString(event);
            boolean isOrder = !storeOrder.isEmpty();
            if (isOrder) {
                UUID.fromString(storeOrder);
            } else {
                UUID.fromString(appointment);
            }
            if (state == null || !state.optString("installationId").equals(data.get("installationId"))
                || expiresAt <= System.currentTimeMillis()) return;
            if (!isOrder && ("call_ended".equals(kind) || "cancelled".equals(kind))) {
                manager(this).cancel("call:" + appointment, POST_ID);
                if ("call_ended".equals(kind)) return;
            }
            if (title(kind).isEmpty()) return;
            if (foreground && ("chat".equals(kind) || "called".equals(kind))) return;
            JSONObject details = new JSONObject(data);
            if (MobilePushStorage.prefs(this).getString("seen:" + event, null) != null) return;
            var editor = MobilePushStorage.prefs(this).edit();
            for (var entry : MobilePushStorage.prefs(this).getAll().entrySet()) {
                if (entry.getKey().startsWith("seen:") && entry.getValue() instanceof String expiry
                        && Long.parseLong(expiry) <= System.currentTimeMillis()) editor.remove(entry.getKey());
            }
            editor.putString("seen:" + event, Long.toString(expiresAt)).apply();
            post(this, details, title(kind), isOrder ? "Toca para ver el pedido" : "Toca para ver el turno", !isOrder);
            if (!isOrder && "chat".equals(kind)) {
                MobilePushStorage.write(this, "event:" + appointment, details);
                enqueue(this, "preview", appointment);
            }
        } catch (Exception ignored) {
            // Un evento vencido o inválido no modifica el turno.
        }
    }

    private static String value(Map<String, String> data, String key) {
        String value = data.get(key);
        return value == null ? "" : value;
    }

    private static String title(String kind) {
        return switch (kind) {
            case "chat" -> "Nuevo mensaje";
            case "booking" -> "Nuevo turno";
            case "rescheduled" -> "Turno actualizado";
            case "cancelled" -> "Turno cancelado";
            case "called" -> "¡Es tu turno!";
            case "order_created" -> "Nuevo pedido en tienda";
            case "order_ready" -> "Pedido listo para recoger";
            case "order_cancelled" -> "Pedido cancelado";
            case "order_expired" -> "Reserva vencida";
            default -> "";
        };
    }

    private static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    static void clearInstallation(Context context) {
        JSONObject current = MobilePushStorage.read(context, MobilePushStorage.INSTALLATION);
        MobilePushStorage.remove(context, MobilePushStorage.INSTALLATION);
        WorkManager.getInstance(context).cancelAllWorkByTag(SESSION_WORK);
        manager(context).cancelAll();
        for (String key : MobilePushStorage.prefs(context).getAll().keySet()) {
            if (key.startsWith("event:") || key.startsWith("reply:") || key.startsWith("seen:")) {
                MobilePushStorage.remove(context, key);
            }
        }
        if (current == null) return;
        String id = current.optString("installationId");
        try {
            MobilePushStorage.write(context, "revoke:" + id, current);
            enqueue(context, "revoke", id);
        } catch (Exception ignored) {
            // La vinculación del dispositivo ya quedó desactivada localmente.
        }
    }

    private static void post(Context context, JSONObject event, String headline, String body, boolean allowReply) {
        var manager = manager(context);
        boolean chat = "chat".equals(event.optString("kind"));
        String channel = chat ? CHAT_CHANNEL : BOOKING_CHANNEL;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(channel,
                chat ? "Chat" : "Turnos y reservas", NotificationManager.IMPORTANCE_HIGH));
        }
        String storeOrder = event.optString("storeOrderId");
        boolean isOrder = !storeOrder.isEmpty();
        String appointment = event.optString("appointmentId");
        String tag = isOrder
            ? "order:" + storeOrder
            : (chat ? "chat:" : "called".equals(event.optString("kind")) ? "call:" : "booking:") + appointment;
        Uri target = isOrder
            ? new Uri.Builder().scheme("pontejevi").authority("pedido").appendPath(storeOrder).build()
            : new Uri.Builder().scheme("pontejevi").authority("turno").appendPath(appointment)
                .appendQueryParameter("chat", chat ? "1" : "0").build();
        Intent open = new Intent(Intent.ACTION_VIEW, target, context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        var tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int icon = android.R.drawable.ic_dialog_info;
        var publicVersion = new NotificationCompat.Builder(context, channel).setSmallIcon(icon)
            .setContentTitle("Ponte Jevi")
            .setContentText(isOrder ? "Actualización de pedido" : (chat ? "Nuevo mensaje" : "Actualización de turno")).build();
        var builder = new NotificationCompat.Builder(context, channel)
            .setSmallIcon(icon).setContentTitle(headline).setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(tap)
            .setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(publicVersion);
        if (chat && allowReply && Build.VERSION.SDK_INT >= 24) {
            Uri replyUri = new Uri.Builder().scheme("pontejevi").authority("responder")
                .appendPath(event.optString("eventId")).build();
            Intent reply = new Intent(context, ReplyReceiver.class).setData(replyUri)
                .putExtra("appointment", appointment);
            int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            var pending = PendingIntent.getBroadcast(context, 0, reply, PendingIntent.FLAG_UPDATE_CURRENT | mutable);
            builder.addAction(new NotificationCompat.Action.Builder(0, "Responder", pending)
                .addRemoteInput(new RemoteInput.Builder(REPLY).setLabel("Mensaje").build())
                .setAllowGeneratedReplies(false).setAuthenticationRequired(true).build());
        }
        if ("called".equals(event.optString("kind"))) {
            long remaining = event.optLong("expiresAt") - System.currentTimeMillis();
            if (remaining <= 0) return;
            builder.setTimeoutAfter(remaining);
        }
        manager.notify(tag, POST_ID, builder.build());
    }

    private static void enqueue(Context context, String operation, String key) {
        var constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        var builder = new OneTimeWorkRequest.Builder(PushWork.class).setConstraints(constraints)
            .setInputData(new Data.Builder().putString("operation", operation).putString("key", key).build());
        if (!"revoke".equals(operation)) builder.addTag(SESSION_WORK);
        WorkManager.getInstance(context).enqueueUniqueWork("pj:" + operation + ":" + key,
            "preview".equals(operation) ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP, builder.build());
    }

    public static class ReplyReceiver extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            var keyguard = context.getSystemService(KeyguardManager.class);
            if (keyguard.isDeviceLocked()) return;
            String appointment = intent.getStringExtra("appointment");
            if (appointment == null || intent.getData() == null) return;
            JSONObject event = MobilePushStorage.read(context, "event:" + appointment);
            JSONObject state = MobilePushStorage.read(context, MobilePushStorage.INSTALLATION);
            var result = RemoteInput.getResultsFromIntent(intent);
            if (event == null || state == null || result == null
                || !event.optString("eventId").equals(intent.getData().getLastPathSegment())
                || !event.optString("installationId").equals(state.optString("installationId"))) return;
            CharSequence reply = result.getCharSequence(REPLY);
            String body = reply == null ? "" : reply.toString().trim();
            if (body.isEmpty()) return;
            if (body.codePointCount(0, body.length()) > 1000) {
                post(context, event, "Mensaje demasiado largo", "Usa hasta 1,000 caracteres.", true);
                return;
            }
            String id = UUID.randomUUID().toString();
            try {
                MobilePushStorage.write(context, "reply:" + id, new JSONObject(event.toString()).put("body", body));
                post(context, event, "Respuesta pendiente", "Se enviará cuando haya conexión.", false);
                enqueue(context, "reply", id);
            } catch (Exception ignored) {
                post(context, event, "No se pudo guardar la respuesta", "Abre el chat para intentarlo de nuevo.", true);
            }
        }
    }

    public static class PushWork extends Worker {
        public PushWork(@NonNull Context context, @NonNull WorkerParameters parameters) {
            super(context, parameters);
        }

        @NonNull
        @Override
        public Result doWork() {
            Context context = getApplicationContext();
            String operation = getInputData().getString("operation");
            String key = getInputData().getString("key");
            if (operation == null || key == null) return Result.failure();
            boolean revoke = "revoke".equals(operation);
            boolean preview = "preview".equals(operation);
            String name = revoke ? "revoke:" + key : (preview ? "event:" : "reply:") + key;
            JSONObject state = MobilePushStorage.read(context, revoke ? name : MobilePushStorage.INSTALLATION);
            JSONObject event = revoke ? null : MobilePushStorage.read(context, name);
            if (state == null || (!revoke && (event == null
                || !state.optString("installationId").equals(event.optString("installationId"))))) return Result.success();
            HttpURLConnection connection = null;
            try {
                JSONObject payload = new JSONObject().put("operation", operation)
                    .put("installationId", state.optString("installationId")).put("credential", state.optString("credential"));
                if (event != null) payload.put("eventId", event.optString("eventId"));
                if (!revoke && !preview) payload.put("requestId", key).put("body", event.optString("body"));
                connection = (HttpURLConnection) new URL(state.getString("endpoint")).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(8000);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setDoOutput(true);
                try (var stream = connection.getOutputStream()) {
                    stream.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                }
                int code = connection.getResponseCode();
                if (code == 429 || code >= 500) return Result.retry();
                if (event != null && currentEvent(context, event)) {
                    if (!preview) post(context, event, code == 200 ? "Respuesta enviada" : "No se pudo enviar",
                        code == 200 ? event.optString("body") : "Abre el chat para intentarlo de nuevo.", code != 200);
                    else if (code == 200) {
                        try (var stream = connection.getInputStream()) {
                            var bytes = new java.io.ByteArrayOutputStream();
                            byte[] buffer = new byte[2048];
                            int length;
                            while ((length = stream.read(buffer)) != -1 && bytes.size() + length <= 16000) {
                                bytes.write(buffer, 0, length);
                            }
                            JSONObject reply = new JSONObject(bytes.toString("UTF-8"));
                            if (currentEvent(context, event)) {
                                post(context, event, reply.optString("sender", "Nuevo mensaje"), reply.optString("body"), true);
                            }
                        }
                    }
                }
                if (!preview) MobilePushStorage.remove(context, name);
                return Result.success();
            } catch (Exception ignored) {
                return Result.retry();
            } finally {
                if (connection != null) connection.disconnect();
            }
        }

        private boolean currentEvent(Context context, JSONObject event) {
            var current = MobilePushStorage.read(context, "event:" + event.optString("appointmentId"));
            var state = MobilePushStorage.read(context, MobilePushStorage.INSTALLATION);
            return !isStopped() && state != null && current != null
                && event.optString("installationId").equals(state.optString("installationId"))
                && event.optString("eventId").equals(current.optString("eventId"));
        }
    }
}
