package com.pontejevi.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.ParcelUuid;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@CapacitorPlugin(
    name = "PonteJeviBleServer",
    permissions = {
        @Permission(
            alias = "bluetooth",
            strings = {
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_SCAN,
            }
        ),
    }
)
public class PonteJeviBleServerPlugin extends Plugin {

    private static final UUID SERVICE_UUID = UUID.fromString("0000ffe0-0000-1000-8000-00805f9b34fb");
    private static final UUID WRITE_CHAR_UUID = UUID.fromString("0000ffe1-0000-1000-8000-00805f9b34fb");
    private static final UUID READ_CHAR_UUID = UUID.fromString("0000ffe2-0000-1000-8000-00805f9b34fb");
    private static final UUID NOTIFY_CHAR_UUID = UUID.fromString("0000ffe3-0000-1000-8000-00805f9b34fb");
    private static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private BluetoothGattServer gattServer;
    private BluetoothLeAdvertiser advertiser;
    private BluetoothGattCharacteristic readCharacteristic;
    private BluetoothGattCharacteristic notifyCharacteristic;
    private volatile byte[] catalogBytes = "{}".getBytes(StandardCharsets.UTF_8);
    private volatile boolean isHosting = false;

    private final Set<BluetoothDevice> connectedDevices = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Set<BluetoothDevice> subscribedDevices = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private PluginCall pendingHostStartCall = null;

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = manager != null ? manager.getAdapter() : null;
        boolean hasBle = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
        boolean enabled = adapter != null && adapter.isEnabled();
        boolean advertisingSupported = enabled && adapter.getBluetoothLeAdvertiser() != null;

        JSObject res = new JSObject();
        res.put("supported", hasBle && adapter != null);
        res.put("enabled", enabled);
        res.put("advertisingSupported", advertisingSupported);
        call.resolve(res);
    }

    @PluginMethod
    public void startBarberHost(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            pendingHostStartCall = call;
            requestPermissionForAlias("bluetooth", call, "bluetoothPermissionsCallback");
            return;
        }
        startHostInternal(call);
    }

    @PermissionCallback
    private void bluetoothPermissionsCallback(PluginCall call) {
        PluginCall targetCall = pendingHostStartCall != null ? pendingHostStartCall : call;
        pendingHostStartCall = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            targetCall.reject("Se requieren permisos de Bluetooth para iniciar la recepción BLE.");
            return;
        }
        startHostInternal(targetCall);
    }

    @SuppressLint("MissingPermission")
    private void startHostInternal(PluginCall call) {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter adapter = manager != null ? manager.getAdapter() : null;
        if (adapter == null) {
            call.reject("Este equipo no dispone de adaptador Bluetooth.");
            return;
        }
        if (!adapter.isEnabled()) {
            call.reject("Enciende el Bluetooth del dispositivo para activar la recepción BLE.");
            return;
        }

        BluetoothLeAdvertiser bleAdvertiser = adapter.getBluetoothLeAdvertiser();
        if (bleAdvertiser == null) {
            call.reject("Este adaptador no soporta modo periférico BLE (advertising).");
            return;
        }

        String catalog = call.getString("catalogJson", "{}");
        catalogBytes = (catalog != null ? catalog : "{}").getBytes(StandardCharsets.UTF_8);

        stopHostInternal();

        gattServer = manager.openGattServer(getContext(), gattCallback);
        if (gattServer == null) {
            call.reject("No se pudo abrir el servidor GATT de Bluetooth LE.");
            return;
        }

        BluetoothGattService service = new BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY);

        BluetoothGattCharacteristic writeChar = new BluetoothGattCharacteristic(
            WRITE_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        );

        readCharacteristic = new BluetoothGattCharacteristic(
            READ_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ,
            BluetoothGattCharacteristic.PERMISSION_READ
        );
        readCharacteristic.setValue(catalogBytes);

        notifyCharacteristic = new BluetoothGattCharacteristic(
            NOTIFY_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY | BluetoothGattCharacteristic.PROPERTY_READ,
            BluetoothGattCharacteristic.PERMISSION_READ
        );
        BluetoothGattDescriptor cccd = new BluetoothGattDescriptor(
            CCCD_UUID,
            BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE
        );
        notifyCharacteristic.addDescriptor(cccd);

        service.addCharacteristic(writeChar);
        service.addCharacteristic(readCharacteristic);
        service.addCharacteristic(notifyCharacteristic);
        gattServer.addService(service);

        advertiser = bleAdvertiser;
        AdvertiseSettings settings = new AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
            .setConnectable(true)
            .setTimeout(0)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
            .build();

        AdvertiseData data = new AdvertiseData.Builder()
            .setIncludeDeviceName(false)
            .setIncludeTxPowerLevel(false)
            .addServiceUuid(new ParcelUuid(SERVICE_UUID))
            .build();

        AdvertiseData scanResponse = new AdvertiseData.Builder()
            .setIncludeDeviceName(true)
            .build();

        pendingHostStartCall = call;
        advertiser.startAdvertising(settings, data, scanResponse, advertiseCallback);
    }

    @PluginMethod
    public void updateCatalog(PluginCall call) {
        String catalog = call.getString("catalogJson", "{}");
        catalogBytes = (catalog != null ? catalog : "{}").getBytes(StandardCharsets.UTF_8);
        if (readCharacteristic != null) {
            readCharacteristic.setValue(catalogBytes);
        }
        call.resolve();
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void notifyClients(PluginCall call) {
        String payload = call.getString("payload", "");
        if (payload == null || payload.isEmpty()) {
            call.reject("El mensaje a notificar está vacío.");
            return;
        }
        if (!isHosting || gattServer == null || notifyCharacteristic == null) {
            call.reject("La recepción BLE no está activa.");
            return;
        }

        byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
        int sent = 0;
        Set<BluetoothDevice> targets = subscribedDevices.isEmpty() ? connectedDevices : subscribedDevices;

        for (BluetoothDevice device : targets) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                int status = gattServer.notifyCharacteristicChanged(device, notifyCharacteristic, false, bytes);
                if (status == BluetoothGatt.GATT_SUCCESS) {
                    sent++;
                }
            } else {
                notifyCharacteristic.setValue(bytes);
                if (gattServer.notifyCharacteristicChanged(device, notifyCharacteristic, false)) {
                    sent++;
                }
            }
        }

        JSObject res = new JSObject();
        res.put("notifiedCount", sent);
        call.resolve(res);
    }

    @PluginMethod
    public void stopBarberHost(PluginCall call) {
        stopHostInternal();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        stopHostInternal();
        super.handleOnDestroy();
    }

    @SuppressLint("MissingPermission")
    private void stopHostInternal() {
        isHosting = false;
        if (advertiser != null) {
            try {
                advertiser.stopAdvertising(advertiseCallback);
            } catch (Exception ignored) {
            }
            advertiser = null;
        }
        if (gattServer != null) {
            try {
                gattServer.close();
            } catch (Exception ignored) {
            }
            gattServer = null;
        }
        connectedDevices.clear();
        subscribedDevices.clear();
        emitClientCount(null);
    }

    private void emitClientCount(String lastAddress) {
        JSObject data = new JSObject();
        data.put("count", connectedDevices.size());
        if (lastAddress != null) {
            data.put("deviceAddress", lastAddress);
        }
        notifyListeners("bleHostClientCount", data);
    }

    private final AdvertiseCallback advertiseCallback = new AdvertiseCallback() {
        @Override
        public void onStartSuccess(AdvertiseSettings settingsInEffect) {
            isHosting = true;
            if (pendingHostStartCall != null) {
                JSObject res = new JSObject();
                res.put("hosting", true);
                res.put("serviceUuid", SERVICE_UUID.toString());
                pendingHostStartCall.resolve(res);
                pendingHostStartCall = null;
            }
        }

        @Override
        public void onStartFailure(int errorCode) {
            isHosting = false;
            if (pendingHostStartCall != null) {
                pendingHostStartCall.reject("No se pudo iniciar el anuncio BLE (código " + errorCode + ").");
                pendingHostStartCall = null;
            }
            stopHostInternal();
        }
    };

    private final BluetoothGattServerCallback gattCallback = new BluetoothGattServerCallback() {
        @Override
        public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                connectedDevices.add(device);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                connectedDevices.remove(device);
                subscribedDevices.remove(device);
            }
            emitClientCount(device.getAddress());
        }

        @SuppressLint("MissingPermission")
        @Override
        public void onCharacteristicReadRequest(
            BluetoothDevice device,
            int requestId,
            int offset,
            BluetoothGattCharacteristic characteristic
        ) {
            if (gattServer == null) {
                return;
            }
            byte[] source = READ_CHAR_UUID.equals(characteristic.getUuid()) ? catalogBytes : new byte[0];
            if (offset >= source.length) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, new byte[0]);
                return;
            }
            byte[] slice = Arrays.copyOfRange(source, offset, source.length);
            gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, slice);
        }

        @SuppressLint("MissingPermission")
        @Override
        public void onCharacteristicWriteRequest(
            BluetoothDevice device,
            int requestId,
            BluetoothGattCharacteristic characteristic,
            boolean preparedWrite,
            boolean responseNeeded,
            int offset,
            byte[] value
        ) {
            if (responseNeeded && gattServer != null) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            }
            if (value != null && value.length > 0) {
                String payload = new String(value, StandardCharsets.UTF_8);
                JSObject event = new JSObject();
                event.put("deviceAddress", device.getAddress());
                event.put("payload", payload);
                notifyListeners("bleHostMessage", event);
            }
        }

        @SuppressLint("MissingPermission")
        @Override
        public void onDescriptorWriteRequest(
            BluetoothDevice device,
            int requestId,
            BluetoothGattDescriptor descriptor,
            boolean preparedWrite,
            boolean responseNeeded,
            int offset,
            byte[] value
        ) {
            if (CCCD_UUID.equals(descriptor.getUuid()) && value != null) {
                if (Arrays.equals(value, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    || Arrays.equals(value, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE)) {
                    subscribedDevices.add(device);
                } else {
                    subscribedDevices.remove(device);
                }
            }
            if (responseNeeded && gattServer != null) {
                gattServer.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            }
        }
    };
}
