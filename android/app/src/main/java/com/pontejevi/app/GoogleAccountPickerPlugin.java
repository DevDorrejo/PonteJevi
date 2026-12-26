package com.pontejevi.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.content.Intent;
import android.os.CancellationSignal;
import android.util.Log;
import androidx.activity.result.ActivityResult;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.GetCredentialUnsupportedException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "GoogleAccountPicker")
public class GoogleAccountPickerPlugin extends Plugin {

    private androidx.activity.result.ActivityResultLauncher<androidx.activity.result.IntentSenderRequest> phoneLauncher;
    private PluginCall phoneCall;

    @Override
    public void load() {
        phoneLauncher = bridge.registerForActivityResult(
            new androidx.activity.result.contract.ActivityResultContracts.StartIntentSenderForResult(),
            this::onPhoneNumberPicked);
    }

    @PluginMethod
    public void pickPhoneNumber(PluginCall call) {
        com.google.android.gms.auth.api.identity.Identity.getSignInClient(getActivity())
            .getPhoneNumberHintIntent(com.google.android.gms.auth.api.identity.GetPhoneNumberHintIntentRequest.builder().build())
            .addOnSuccessListener(pending -> {
                try {
                    if (phoneCall != null) {
                        call.resolve(new JSObject());
                        return;
                    }
                    phoneCall = call;
                    phoneLauncher.launch(new androidx.activity.result.IntentSenderRequest.Builder(pending).build());
                } catch (Exception ignored) {
                    phoneCall = null;
                    call.resolve(new JSObject());
                }
            })
            .addOnFailureListener(error -> call.resolve(new JSObject()));
    }

    private void onPhoneNumberPicked(androidx.activity.result.ActivityResult result) {
        PluginCall call = phoneCall;
        phoneCall = null;
        if (call == null) return;
        JSObject response = new JSObject();
        if (result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
            try {
                response.put("phone", com.google.android.gms.auth.api.identity.Identity
                    .getSignInClient(getActivity()).getPhoneNumberFromIntent(result.getData()));
            } catch (com.google.android.gms.common.api.ApiException ignored) {
                // La entrada manual queda disponible.
            }
        }
        call.resolve(response);
    }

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

    @PluginMethod
    public void signInWithGoogleCredential(PluginCall call) {
        String serverClientId = call.getString("serverClientId");
        String nonce = call.getString("nonce");
        if (serverClientId == null || serverClientId.trim().isEmpty()) {
            call.reject("CREDENTIAL_ERROR: Missing serverClientId");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("CREDENTIAL_ERROR: Activity unavailable");
            return;
        }

        final ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            GetSignInWithGoogleOption.Builder optionBuilder =
                new GetSignInWithGoogleOption.Builder(serverClientId.trim());

            if (nonce != null && !nonce.trim().isEmpty()) {
                optionBuilder.setNonce(nonce.trim());
            }

            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(optionBuilder.build())
                .build();

            CredentialManager credentialManager = CredentialManager.create(activity);
            CancellationSignal cancellationSignal = new CancellationSignal();

            credentialManager.getCredentialAsync(
                activity,
                request,
                cancellationSignal,
                executor,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        try {
                            GoogleIdTokenCredential cred =
                                GoogleIdTokenCredential.createFrom(response.getCredential().getData());
                            JSObject ret = new JSObject();
                            ret.put("idToken", cred.getIdToken());
                            ret.put("email", cred.getId() != null ? cred.getId().trim().toLowerCase(Locale.ROOT) : "");
                            ret.put("displayName", cred.getDisplayName() != null ? cred.getDisplayName().trim() : "");
                            activity.runOnUiThread(() -> call.resolve(ret));
                        } catch (Exception parseErr) {
                            final String errMsg = "CREDENTIAL_ERROR: " + parseErr.getMessage();
                            activity.runOnUiThread(() -> call.reject(errMsg));
                        } finally {
                            executor.shutdown();
                        }
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        try {
                            String msg = e.getMessage() != null ? e.getMessage() : "";
                            String lower = msg.toLowerCase(Locale.ROOT);
                            Log.w("GoogleAccountPicker", "Credential error: " + e.getType() + " - " + msg);
                            final String rejectReason;
                            if (e instanceof NoCredentialException || e instanceof GetCredentialUnsupportedException) {
                                rejectReason = "UNSUPPORTED: " + msg;
                            } else if (
                                e instanceof GetCredentialCancellationException
                                    && !lower.contains("reauth")
                                    && !lower.contains("unregistered")
                                    && !lower.contains("developer")
                                    && !lower.contains("16")
                            ) {
                                rejectReason = "CANCELLED";
                            } else {
                                rejectReason = "CREDENTIAL_ERROR: " + (msg.isEmpty() ? e.getType() : msg);
                            }
                            activity.runOnUiThread(() -> call.reject(rejectReason));
                        } finally {
                            executor.shutdown();
                        }
                    }
                }
            );
        } catch (Exception e) {
            executor.shutdown();
            final String errMsg = "CREDENTIAL_ERROR: " + e.getMessage();
            activity.runOnUiThread(() -> call.reject(errMsg));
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
