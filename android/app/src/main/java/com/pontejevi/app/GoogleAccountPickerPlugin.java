package com.pontejevi.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "GoogleAccountPicker")
public class GoogleAccountPickerPlugin extends Plugin {

    @PluginMethod
    public void pickGoogleAccount(PluginCall call) {
        try {
            Intent intent = AccountManager.newChooseAccountIntent(
                null,
                null,
                new String[]{"com.google"},
                null,
                null,
                null,
                null
            );
            startActivityForResult(call, intent, "handleAccountPickResult");
        } catch (Exception e) {
            call.reject("ACCOUNT_PICKER_ERROR: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handleAccountPickResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Intent data = result.getData();
            String email = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
            String accountType = data.getStringExtra(AccountManager.KEY_ACCOUNT_TYPE);
            if (email != null && !email.trim().isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("email", email.trim());
                ret.put("accountType", accountType != null ? accountType : "com.google");
                call.resolve(ret);
                return;
            }
        }
        call.reject("CANCELLED");
    }
}
