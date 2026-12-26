package com.pontejevi.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class MobilePushStorage {
    private static final String KEY_ALIAS = "pontejevi.mobile.push";
    static final String INSTALLATION = "installation";

    private MobilePushStorage() {}

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("mobile_push", Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.getKey(KEY_ALIAS, null) instanceof SecretKey existing) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    static synchronized JSONObject activate(Context context, String userId, String endpoint) throws Exception {
        URI url = URI.create(endpoint);
        if (!"https".equals(url.getScheme()) || url.getHost() == null
                || !"/functions/v1/mobile-notifications".equals(url.getPath()) || userId.trim().isEmpty()) {
            throw new IllegalArgumentException("Registro inválido");
        }
        JSONObject current = read(context, INSTALLATION);
        if (current != null && userId.equals(current.optString("userId")) && endpoint.equals(current.optString("endpoint"))) {
            return current;
        }
        MobileMessagingService.clearInstallation(context);
        JSONObject next = new JSONObject().put("userId", userId).put("endpoint", endpoint)
            .put("installationId", UUID.randomUUID().toString())
            .put("credential", UUID.randomUUID().toString() + UUID.randomUUID());
        write(context, INSTALLATION, next);
        return next;
    }

    static void write(Context context, String name, JSONObject value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        String packed = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "."
            + Base64.encodeToString(cipher.doFinal(value.toString().getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        if (!prefs(context).edit().putString(name, packed).commit()) throw new IllegalStateException("No se pudo guardar");
    }

    static JSONObject read(Context context, String name) {
        String packed = prefs(context).getString(name, null);
        if (packed == null) return null;
        try {
            String[] parts = packed.split("\\.", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            return new JSONObject(new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            remove(context, name);
            return null;
        }
    }

    static void remove(Context context, String name) {
        prefs(context).edit().remove(name).apply();
    }
}
