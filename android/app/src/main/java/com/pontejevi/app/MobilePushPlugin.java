package com.pontejevi.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(name = "MobilePush")
public class MobilePushPlugin extends Plugin {
    @PluginMethod
    public void prepare(PluginCall call) {
        FirebaseApp firebase = FirebaseApp.initializeApp(getContext());
        if (firebase == null) {
            call.resolve(new JSObject());
            return;
        }
        try {
            final var state = MobilePushStorage.activate(
                getContext(), call.getString("userId", ""), call.getString("endpoint", ""));
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (!task.isSuccessful()) {
                    call.resolve(new JSObject());
                    return;
                }
                JSObject result = new JSObject();
                result.put("installationId", state.optString("installationId"));
                result.put("credential", state.optString("credential"));
                result.put("token", task.getResult());
                call.resolve(result);
            });
        } catch (Exception error) {
            call.reject("No se pudo preparar las notificaciones");
        }
    }

    @PluginMethod
    public void deactivate(PluginCall call) {
        MobileMessagingService.clearInstallation(getContext());
        call.resolve();
    }
}
