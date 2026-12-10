package com.pontejevi.app;

import android.app.Activity;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.os.Bundle;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

@CapacitorPlugin(name = "PonteJeviNfc")
public class PonteJeviNfcPlugin extends Plugin {

    private static final int READER_FLAGS =
        NfcAdapter.FLAG_READER_NFC_A
            | NfcAdapter.FLAG_READER_NFC_B
            | NfcAdapter.FLAG_READER_NFC_F
            | NfcAdapter.FLAG_READER_NFC_V
            | NfcAdapter.FLAG_READER_NFC_BARCODE;

    private enum SessionMode {
        IDLE,
        READ,
        WRITE,
    }

    private SessionMode sessionMode = SessionMode.IDLE;
    private String pendingWriteText = null;
    private PluginCall pendingWriteCall = null;

    @PluginMethod
    public void getStatus(PluginCall call) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        JSObject result = new JSObject();
        result.put("supported", adapter != null);
        result.put("enabled", adapter != null && adapter.isEnabled());
        call.resolve(result);
    }

    @PluginMethod
    public void startRead(PluginCall call) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        if (adapter == null) {
            call.reject("Este dispositivo no tiene chip NFC.");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("El NFC está desactivado en los ajustes del sistema.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("La actividad de Android no está disponible.");
            return;
        }

        disableReaderInternal(adapter, activity);
        sessionMode = SessionMode.READ;
        pendingWriteText = null;
        pendingWriteCall = null;

        enableReaderInternal(adapter, activity);
        call.resolve();
    }

    @PluginMethod
    public void writeText(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            call.reject("El contenido para grabar en la etiqueta NFC está vacío.");
            return;
        }

        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        if (adapter == null) {
            call.reject("Este dispositivo no tiene chip NFC.");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("El NFC está desactivado en los ajustes del sistema.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("La actividad de Android no está disponible.");
            return;
        }

        disableReaderInternal(adapter, activity);
        sessionMode = SessionMode.WRITE;
        pendingWriteText = text;
        pendingWriteCall = call;
        enableReaderInternal(adapter, activity);
    }

    @PluginMethod
    public void stopSession(PluginCall call) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        Activity activity = getActivity();
        disableReaderInternal(adapter, activity);
        sessionMode = SessionMode.IDLE;
        pendingWriteText = null;
        if (pendingWriteCall != null) {
            pendingWriteCall.reject("Operación NFC cancelada.");
            pendingWriteCall = null;
        }
        call.resolve();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        Activity activity = getActivity();
        disableReaderInternal(adapter, activity);
        sessionMode = SessionMode.IDLE;
        pendingWriteText = null;
        if (pendingWriteCall != null) {
            pendingWriteCall.reject("Sesión NFC pausada al salir de la pantalla.");
            pendingWriteCall = null;
        }
    }

    private void enableReaderInternal(NfcAdapter adapter, Activity activity) {
        Bundle options = new Bundle();
        options.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250);
        adapter.enableReaderMode(activity, this::handleDiscoveredTag, READER_FLAGS, options);
    }

    private void disableReaderInternal(NfcAdapter adapter, Activity activity) {
        if (adapter != null && activity != null) {
            try {
                adapter.disableReaderMode(activity);
            } catch (Exception ignored) {
                // La actividad pudo haber cerrado su ventana antes del pause
            }
        }
    }

    private void handleDiscoveredTag(Tag tag) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(getContext());
        Activity activity = getActivity();
        String tagId = formatTagId(tag.getId());

        if (sessionMode == SessionMode.WRITE && pendingWriteCall != null && pendingWriteText != null) {
            PluginCall writeCall = pendingWriteCall;
            String text = pendingWriteText;
            pendingWriteCall = null;
            pendingWriteText = null;
            sessionMode = SessionMode.IDLE;
            disableReaderInternal(adapter, activity);

            try {
                int bytesWritten = writeNdefTextToTag(tag, text);
                JSObject result = new JSObject();
                result.put("tagId", tagId);
                result.put("bytesWritten", bytesWritten);
                writeCall.resolve(result);
            } catch (Exception ex) {
                writeCall.reject(ex.getMessage() != null ? ex.getMessage() : "Error al grabar etiqueta NFC.");
            }
            return;
        }

        if (sessionMode == SessionMode.READ) {
            sessionMode = SessionMode.IDLE;
            disableReaderInternal(adapter, activity);

            JSArray recordsArray = new JSArray();
            Ndef ndef = Ndef.get(tag);
            if (ndef != null) {
                try {
                    ndef.connect();
                    NdefMessage message = ndef.getNdefMessage();
                    if (message != null) {
                        for (NdefRecord record : message.getRecords()) {
                            String decoded = decodeRecordText(record);
                            if (!decoded.isEmpty()) {
                                recordsArray.put(decoded);
                            }
                        }
                    }
                } catch (Exception ignored) {
                    // Se reporta la lista vacía si la etiqueta no es legible
                } finally {
                    try {
                        ndef.close();
                    } catch (Exception ignored) {
                    }
                }
            }

            JSObject payload = new JSObject();
            payload.put("tagId", tagId);
            payload.put("records", recordsArray);
            notifyListeners("nfcTagRead", payload);
        }
    }

    private int writeNdefTextToTag(Tag tag, String text) throws Exception {
        NdefRecord record = NdefRecord.createTextRecord("es", text);
        NdefMessage message = new NdefMessage(new NdefRecord[] { record });
        byte[] encoded = message.toByteArray();

        Ndef ndef = Ndef.get(tag);
        if (ndef != null) {
            try {
                ndef.connect();
                if (!ndef.isWritable()) {
                    throw new Exception("La etiqueta NFC es de solo lectura.");
                }
                if (ndef.getMaxSize() < encoded.length) {
                    throw new Exception("La etiqueta no tiene capacidad suficiente (" + ndef.getMaxSize() + " bytes).");
                }
                ndef.writeNdefMessage(message);
                return encoded.length;
            } finally {
                try {
                    ndef.close();
                } catch (Exception ignored) {
                }
            }
        }

        NdefFormatable formatable = NdefFormatable.get(tag);
        if (formatable != null) {
            try {
                formatable.connect();
                formatable.format(message);
                return encoded.length;
            } finally {
                try {
                    formatable.close();
                } catch (Exception ignored) {
                }
            }
        }

        throw new Exception("La etiqueta detectada no admite formato NDEF.");
    }

    private String decodeRecordText(NdefRecord record) {
        byte[] payload = record.getPayload();
        if (payload == null || payload.length == 0) {
            return "";
        }

        if (record.getTnf() == NdefRecord.TNF_WELL_KNOWN && Arrays.equals(record.getType(), NdefRecord.RTD_TEXT)) {
            int status = payload[0] & 0xFF;
            int languageLength = status & 0x3F;
            if (1 + languageLength <= payload.length) {
                Charset charset = (status & 0x80) == 0 ? StandardCharsets.UTF_8 : StandardCharsets.UTF_16;
                return new String(payload, 1 + languageLength, payload.length - 1 - languageLength, charset);
            }
        }

        return new String(payload, StandardCharsets.UTF_8);
    }

    private String formatTagId(byte[] id) {
        if (id == null || id.length == 0) {
            return "NFC-TAG";
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < id.length; i++) {
            if (i > 0) {
                sb.append(':');
            }
            sb.append(String.format("%02X", id[i] & 0xFF));
        }
        return sb.toString();
    }
}
