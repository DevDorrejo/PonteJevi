package com.pontejevi.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.NetworkInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WpsInfo;
import android.net.wifi.p2p.WifiP2pConfig;
import android.net.wifi.p2p.WifiP2pDevice;
import android.net.wifi.p2p.WifiP2pDeviceList;
import android.net.wifi.p2p.WifiP2pInfo;
import android.net.wifi.p2p.WifiP2pManager;
import android.os.Build;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "PonteJeviWifiDirect",
    permissions = {
        @Permission(alias = "nearbyWifi", strings = { Manifest.permission.NEARBY_WIFI_DEVICES }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION }),
    }
)
public class PonteJeviWifiDirectPlugin extends Plugin {

    private static final int P2P_SOCKET_PORT = 8988;

    private WifiP2pManager manager;
    private WifiP2pManager.Channel channel;
    private BroadcastReceiver receiver;

    private volatile boolean wifiP2pEnabled = false;
    private volatile String thisDeviceName = "Dispositivo Android";
    private volatile boolean groupFormed = false;
    private volatile boolean isGroupOwner = false;
    private volatile String groupOwnerAddress = null;

    private ServerSocket serverSocket;
    private Socket clientSocket;
    private final List<Socket> hostClientSockets = new CopyOnWriteArrayList<>();
    private final ExecutorService ioExecutor = Executors.newCachedThreadPool();

    private PluginCall pendingActionCall = null;
    private String pendingActionType = null;
    private String pendingConnectAddress = null;

    @Override
    public void load() {
        manager = (WifiP2pManager) getContext().getSystemService(Context.WIFI_P2P_SERVICE);
        if (manager != null) {
            channel = manager.initialize(getContext(), Looper.getMainLooper(), null);
        }

        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager != null) {
            wifiP2pEnabled = wifiManager.isWifiEnabled();
        }

        IntentFilter filter = new IntentFilter();
        filter.addAction(WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION);
        filter.addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION);
        filter.addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION);
        filter.addAction(WifiP2pManager.WIFI_P2P_THIS_DEVICE_CHANGED_ACTION);

        receiver = new BroadcastReceiver() {
            @SuppressLint("MissingPermission")
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent.getAction();
                if (WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION.equals(action)) {
                    int state = intent.getIntExtra(WifiP2pManager.EXTRA_WIFI_STATE, -1);
                    wifiP2pEnabled = (state == WifiP2pManager.WIFI_P2P_STATE_ENABLED);
                    emitStatus();
                } else if (WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION.equals(action)) {
                    if (manager != null && channel != null && hasWifiDirectPermission()) {
                        manager.requestPeers(channel, PonteJeviWifiDirectPlugin.this::handlePeersAvailable);
                    }
                } else if (WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION.equals(action)) {
                    if (manager == null || channel == null) {
                        return;
                    }
                    NetworkInfo networkInfo = intent.getParcelableExtra(WifiP2pManager.EXTRA_NETWORK_INFO);
                    if (networkInfo != null && networkInfo.isConnected()) {
                        manager.requestConnectionInfo(channel, PonteJeviWifiDirectPlugin.this::handleConnectionInfo);
                    } else {
                        groupFormed = false;
                        isGroupOwner = false;
                        groupOwnerAddress = null;
                        closeSockets();
                        emitStatus();
                    }
                } else if (WifiP2pManager.WIFI_P2P_THIS_DEVICE_CHANGED_ACTION.equals(action)) {
                    WifiP2pDevice dev = intent.getParcelableExtra(WifiP2pManager.EXTRA_WIFI_P2P_DEVICE);
                    if (dev != null && dev.deviceName != null && !dev.deviceName.isEmpty()) {
                        thisDeviceName = dev.deviceName;
                        emitStatus();
                    }
                }
            }
        };

        ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_EXPORTED);
        refreshDeviceIdentity();
    }

    @SuppressLint("MissingPermission")
    private void refreshDeviceIdentity() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && manager != null && channel != null && hasWifiDirectPermission()) {
            try {
                manager.requestDeviceInfo(channel, device -> {
                    if (device != null && device.deviceName != null && !device.deviceName.isEmpty()) {
                        thisDeviceName = device.deviceName;
                        emitStatus();
                    }
                });
            } catch (Exception ignored) {
            }
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        refreshDeviceIdentity();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void discoverPeers(PluginCall call) {
        if (!ensureReadyOrRequestPermission(call, "discover", null)) {
            return;
        }
        runDiscoverPeers(call);
    }

    @PluginMethod
    public void startBarberGroup(PluginCall call) {
        if (!ensureReadyOrRequestPermission(call, "host", null)) {
            return;
        }
        runStartBarberGroup(call);
    }

    @PluginMethod
    public void connectToPeer(PluginCall call) {
        String address = call.getString("deviceAddress", "");
        if (address == null || address.trim().isEmpty()) {
            call.reject("Falta la dirección MAC del dispositivo Wi-Fi Direct.");
            return;
        }
        if (!ensureReadyOrRequestPermission(call, "connect", address.trim())) {
            return;
        }
        runConnectToPeer(call, address.trim());
    }

    @PluginMethod
    public void sendMessage(PluginCall call) {
        String payload = call.getString("payload", "");
        if (payload == null || payload.isEmpty()) {
            call.reject("El mensaje Wi-Fi Direct está vacío.");
            return;
        }
        final String line = payload.replace("\n", " ") + "\n";

        ioExecutor.execute(() -> {
            int sent = 0;
            if (clientSocket != null && !clientSocket.isClosed() && clientSocket.isConnected()) {
                if (writeLineToSocket(clientSocket, line)) {
                    sent++;
                }
            }
            for (Socket peerSocket : hostClientSockets) {
                if (peerSocket != null && !peerSocket.isClosed() && peerSocket.isConnected()) {
                    if (writeLineToSocket(peerSocket, line)) {
                        sent++;
                    }
                } else {
                    hostClientSockets.remove(peerSocket);
                }
            }
            if (sent == 0) {
                call.reject("No hay un enlace TCP Wi-Fi Direct conectado todavía.");
                return;
            }
            JSObject res = new JSObject();
            res.put("sentCount", sent);
            call.resolve(res);
        });
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void disconnect(PluginCall call) {
        closeSockets();
        groupFormed = false;
        isGroupOwner = false;
        groupOwnerAddress = null;
        if (manager != null && channel != null) {
            try {
                manager.stopPeerDiscovery(channel, null);
                manager.removeGroup(channel, new WifiP2pManager.ActionListener() {
                    @Override
                    public void onSuccess() {
                        emitStatus();
                        call.resolve();
                    }

                    @Override
                    public void onFailure(int reason) {
                        emitStatus();
                        call.resolve();
                    }
                });
                return;
            } catch (Exception ignored) {
            }
        }
        emitStatus();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        closeSockets();
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (Exception ignored) {
            }
            receiver = null;
        }
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    private boolean hasWifiDirectPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return getPermissionState("nearbyWifi") == PermissionState.GRANTED;
        }
        return getPermissionState("location") == PermissionState.GRANTED;
    }

    private boolean ensureReadyOrRequestPermission(PluginCall call, String actionType, String connectAddress) {
        boolean hasFeature = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT);
        if (!hasFeature || manager == null || channel == null) {
            call.reject("Este dispositivo no soporta Wi-Fi Direct.");
            return false;
        }
        if (!hasWifiDirectPermission()) {
            pendingActionCall = call;
            pendingActionType = actionType;
            pendingConnectAddress = connectAddress;
            String alias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "nearbyWifi" : "location";
            requestPermissionForAlias(alias, call, "wifiPermissionCallback");
            return false;
        }
        return true;
    }

    @PermissionCallback
    private void wifiPermissionCallback(PluginCall call) {
        PluginCall targetCall = pendingActionCall != null ? pendingActionCall : call;
        String actionType = pendingActionType;
        String address = pendingConnectAddress;
        pendingActionCall = null;
        pendingActionType = null;
        pendingConnectAddress = null;

        if (!hasWifiDirectPermission()) {
            targetCall.reject("Se requiere permiso de dispositivos Wi-Fi cercanos para usar Wi-Fi Direct.");
            return;
        }
        refreshDeviceIdentity();

        if ("discover".equals(actionType)) {
            runDiscoverPeers(targetCall);
        } else if ("host".equals(actionType)) {
            runStartBarberGroup(targetCall);
        } else if ("connect".equals(actionType) && address != null) {
            runConnectToPeer(targetCall, address);
        } else {
            targetCall.resolve();
        }
    }

    @SuppressLint("MissingPermission")
    private void runDiscoverPeers(PluginCall call) {
        manager.discoverPeers(channel, new WifiP2pManager.ActionListener() {
            @Override
            public void onSuccess() {
                manager.requestPeers(channel, PonteJeviWifiDirectPlugin.this::handlePeersAvailable);
                call.resolve();
            }

            @Override
            public void onFailure(int reason) {
                call.reject(describeP2pFailure("No se pudo iniciar el descubrimiento Wi-Fi Direct", reason));
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void runStartBarberGroup(PluginCall call) {
        startHostSocketServer();
        manager.removeGroup(channel, new WifiP2pManager.ActionListener() {
            @Override
            public void onSuccess() {
                createGroupNow(call);
            }

            @Override
            public void onFailure(int reason) {
                createGroupNow(call);
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void createGroupNow(PluginCall call) {
        manager.createGroup(channel, new WifiP2pManager.ActionListener() {
            @Override
            public void onSuccess() {
                groupFormed = true;
                isGroupOwner = true;
                emitStatus();
                call.resolve(buildStatusObject());
            }

            @Override
            public void onFailure(int reason) {
                if (reason == WifiP2pManager.BUSY) {
                    emitStatus();
                    call.resolve(buildStatusObject());
                    return;
                }
                closeSockets();
                call.reject(describeP2pFailure("No se pudo crear el grupo Wi-Fi Direct", reason));
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void runConnectToPeer(PluginCall call, String address) {
        WifiP2pConfig config = new WifiP2pConfig();
        config.deviceAddress = address;
        config.wps.setup = WpsInfo.PBC;

        manager.connect(channel, config, new WifiP2pManager.ActionListener() {
            @Override
            public void onSuccess() {
                call.resolve();
            }

            @Override
            public void onFailure(int reason) {
                call.reject(describeP2pFailure("No se pudo conectar al par Wi-Fi Direct", reason));
            }
        });
    }

    private void handlePeersAvailable(WifiP2pDeviceList peerList) {
        JSArray peers = new JSArray();
        for (WifiP2pDevice dev : peerList.getDeviceList()) {
            JSObject obj = new JSObject();
            obj.put("deviceName", dev.deviceName != null && !dev.deviceName.isEmpty() ? dev.deviceName : dev.deviceAddress);
            obj.put("deviceAddress", dev.deviceAddress);
            obj.put("status", mapPeerStatus(dev.status));
            obj.put("primaryDeviceType", dev.primaryDeviceType);
            peers.put(obj);
        }
        JSObject event = new JSObject();
        event.put("peers", peers);
        notifyListeners("wifiPeersUpdated", event);
    }

    private void handleConnectionInfo(WifiP2pInfo info) {
        if (info == null) {
            return;
        }
        groupFormed = info.groupFormed;
        isGroupOwner = info.isGroupOwner;
        groupOwnerAddress = info.groupOwnerAddress != null ? info.groupOwnerAddress.getHostAddress() : null;

        if (info.groupFormed && info.isGroupOwner) {
            startHostSocketServer();
        } else if (info.groupFormed && info.groupOwnerAddress != null) {
            connectClientSocket(info.groupOwnerAddress.getHostAddress());
        }
        emitStatus();
    }

    private void startHostSocketServer() {
        if (serverSocket != null && !serverSocket.isClosed()) {
            return;
        }
        ioExecutor.execute(() -> {
            try {
                serverSocket = new ServerSocket();
                serverSocket.setReuseAddress(true);
                serverSocket.bind(new InetSocketAddress(P2P_SOCKET_PORT));
                emitStatus();
                while (serverSocket != null && !serverSocket.isClosed()) {
                    Socket incoming = serverSocket.accept();
                    hostClientSockets.add(incoming);
                    emitStatus();
                    readLinesFromSocket(incoming, () -> {
                        hostClientSockets.remove(incoming);
                        emitStatus();
                    });
                }
            } catch (Exception ignored) {
            }
        });
    }

    private void connectClientSocket(String hostAddress) {
        if (clientSocket != null && !clientSocket.isClosed() && clientSocket.isConnected()) {
            return;
        }
        ioExecutor.execute(() -> {
            try {
                Socket socket = new Socket();
                socket.connect(new InetSocketAddress(hostAddress, P2P_SOCKET_PORT), 5000);
                clientSocket = socket;
                emitStatus();
                readLinesFromSocket(socket, () -> {
                    clientSocket = null;
                    emitStatus();
                });
            } catch (Exception ex) {
                emitStatus();
            }
        });
    }

    private void readLinesFromSocket(Socket socket, Runnable onClosed) {
        ioExecutor.execute(() -> {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.trim().isEmpty()) {
                        JSObject event = new JSObject();
                        event.put("payload", line);
                        notifyListeners("wifiMessageReceived", event);
                    }
                }
            } catch (Exception ignored) {
            } finally {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
                onClosed.run();
            }
        });
    }

    private boolean writeLineToSocket(Socket socket, String line) {
        try {
            BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(), StandardCharsets.UTF_8));
            writer.write(line);
            writer.flush();
            return true;
        } catch (Exception ex) {
            return false;
        }
    }

    private void closeSockets() {
        if (clientSocket != null) {
            try {
                clientSocket.close();
            } catch (Exception ignored) {
            }
            clientSocket = null;
        }
        for (Socket s : hostClientSockets) {
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
        hostClientSockets.clear();
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Exception ignored) {
            }
            serverSocket = null;
        }
    }

    private JSObject buildStatusObject() {
        boolean hasFeature = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_WIFI_DIRECT);
        boolean socketConnected = (clientSocket != null && clientSocket.isConnected() && !clientSocket.isClosed())
            || !hostClientSockets.isEmpty();

        JSObject status = new JSObject();
        status.put("supported", hasFeature && manager != null);
        status.put("enabled", wifiP2pEnabled);
        status.put("thisDeviceName", thisDeviceName);
        status.put("groupFormed", groupFormed);
        status.put("isGroupOwner", isGroupOwner);
        status.put("groupOwnerAddress", groupOwnerAddress);
        status.put("socketConnected", socketConnected);
        return status;
    }

    private void emitStatus() {
        notifyListeners("wifiStatusChanged", buildStatusObject());
    }

    private String mapPeerStatus(int status) {
        switch (status) {
            case WifiP2pDevice.CONNECTED:
                return "connected";
            case WifiP2pDevice.INVITED:
                return "invited";
            case WifiP2pDevice.FAILED:
                return "failed";
            case WifiP2pDevice.AVAILABLE:
                return "available";
            default:
                return "unavailable";
        }
    }

    private String describeP2pFailure(String prefix, int reason) {
        switch (reason) {
            case WifiP2pManager.P2P_UNSUPPORTED:
                return prefix + ": Wi-Fi Direct no compatible en este dispositivo.";
            case WifiP2pManager.BUSY:
                return prefix + ": el adaptador Wi-Fi está ocupado; espera unos segundos.";
            default:
                return prefix + " (código " + reason + "). Verifica que el Wi-Fi esté encendido.";
        }
    }
}
