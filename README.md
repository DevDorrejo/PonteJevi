# Ponte Jevi RD

Aplicación móvil desarrollada con **Ionic + Angular + Capacitor** para gestionar citas, turnos en vivo y catálogo de servicios entre clientes y barberos.

## Flujo principal de la aplicación

### Acceso (`/auth`)
- Inicio de sesión y registro seleccionando tipo de cuenta (**Cliente** o **Barbero**).
- Acceso con cuenta **Google / Gmail** mediante selector rápido o correo personalizado.
- Acceso directo con los usuarios registrados en el sistema.

### Flujo del Cliente (`/client/*`)
- **Mi turno (`/client/home`):** muestra el estado del turno en tiempo real (aviso cuando el barbero llama a silla), pestañas **Próximas** e **Historial**, swipe bidireccional (derecha para editar, izquierda para borrar con deshacer), long-press para menú de opciones al momento y pull-to-refresh para sincronizar.
- **Agendar cita (`/client/book`):** buscador y filtros de barberos, catálogo de servicios activos, selección de fecha y hora, nota opcional y guía técnica de degradado con gesto **Pinch/Zoom** o subida de foto de referencia.
- **Mi perfil (`/client/profile`):** edición del nombre, teléfono y preferencia de corte, con acceso a soporte y cierre de sesión.

### Flujo del Barbero (`/pro/*`)
- **Turnos del día (`/pro/queue`):** métricas operativas del día, control de silla activa, lista de turnos en espera con botón directo **LLAMAR**, swipe bidireccional (derecha para editar, izquierda para borrar con deshacer) y long-press para acciones rápidas.
- **Mis servicios (`/pro/services`):** formulario con etiquetas claras por campo para agregar servicios, interruptor para pausar o activar, y edición o eliminación directa, por swipe bidireccional o con presión fija contextual.
- **Perfil Pro (`/pro/settings`):** edición completa del perfil del barbero, modalidad (barbería o independiente), sector, silla, especialidad y horario laboral.

En Android, **Perfil** y **Ajustes** muestran **Correo** como dato de solo lectura. **Ayuda** permite enviar reportes y consultar el código de seguimiento. Los reportes incluyen información técnica únicamente cuando se selecciona **Adjuntar información técnica**. Las opciones de suscripción en el formulario corresponden a barberos y propietarios.

### Navegación, conectividad y gestos implementados
- **Detección de red y modo offline (`@capacitor/network` + `@ionic/storage-angular`):** indicador superior en tiempo real (`En línea` / `Sin conexión`), guardado persistente y cola de cambios. Al recuperar la conexión, la cola actualiza una copia local de demostración y retira cada operación después de guardarla. La app todavía no tiene backend ni comparte datos entre dispositivos.
- **Barra de navegación inferior** de ancho completo con 3 pestañas de igual tamaño tanto para Cliente como para Barbero, en móvil, tablet y escritorio.
- **Gestos táctiles nativos:** **Swipe** (`ion-item-sliding`), **Pull-to-refresh** (`ion-refresher`), **Pinch/Zoom** y **Long-press**.

## Estructura del proyecto

- `src/app/core/`: modelos, servicio de conectividad (`network.service.ts`), almacenamiento offline (`offline-storage.service.ts`) y estado de la aplicación.
- `src/app/shared/components/network-banner/`: banner superior reactivo para mostrar el estado de red y sincronización.
- `src/app/shared/directives/`: directivas personalizadas para `pinch-zoom` y `long-press`.
- `src/app/features/`: vistas de acceso, flujo cliente (`client-home`, `client-book`, `client-profile`) y flujo barbero (`pro-queue`, `pro-services`, `pro-settings`).
- `android/`: proyecto nativo Android configurado con Capacitor.

## Cómo ejecutarlo localmente

```bash
npm install
npm start
```

Para generar el build web o sincronizar con Android:

```bash
npm run build
npx cap sync android
```

## Entrega AP4

La sincronización de esta práctica utiliza un destino local de prueba. La
rúbrica no exige un backend. El plugin informa el estado de la red, que no
garantiza acceso a internet.

El estado de la app, las operaciones pendientes y la copia de demostración se
guardan juntos con Ionic Storage bajo la clave `ponte_jevi_offline_v2`. Una
operación incluye sus datos y se procesa en orden; si la escritura falla, sigue
pendiente. También se recuperan los pendientes al abrir la app con conexión.
Los perfiles y las cuentas permanecen en el almacenamiento de este dispositivo;
la cola de AP4 cubre las citas y los servicios.

Pruebas y compilación del proyecto:

```bash
npm test
npm run build
npx cap sync android
```

## Conectividad móvil (Bluetooth LE, Wi-Fi Direct y NFC)

- **Pestaña Conectar (`/connectivity`):** conectividad inalámbrica entre dispositivos para sincronizar la tableta del barbero y el teléfono del cliente sin depender de Internet:
  - **Bluetooth LE (`src/app/core/services/bluetooth.service.ts` + `PonteJeviBleServerPlugin.java`):** escaneo y conexión GATT mediante `@capacitor-community/bluetooth-le` (y **Web Bluetooth API** en navegador) y modo recepción anfitrión para anunciar el servicio `0000ffe0`, recibir citas y emitir llamados en vivo.
  - **Wi-Fi Direct (`src/app/core/services/wifi-direct.service.ts` + `PonteJeviWifiDirectPlugin.java`):** enlace P2P directo (`WifiP2pManager` + socket TCP `8988`) para transferir citas completas con fotos de referencia del corte y catálogos sin router.
  - **NFC (`src/app/core/services/nfc.service.ts` + `PonteJeviNfcPlugin.java`):** lectura y escritura NDEF condicional cuando el dispositivo físico dispone de chip NFC.
- **Permisos Android:** declarados en `android/app/src/main/AndroidManifest.xml` (`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`, `BLUETOOTH_ADVERTISE`, `NEARBY_WIFI_DEVICES`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE`, `ACCESS_FINE_LOCATION`, `NFC`).

## Servicios de Localización y Sensores

- **Pestaña Mapa (`/location`):** integración de geolocalización real, mapa interactivo, geofencing con Haversine y sensores del dispositivo (`src/app/features/location/`):
  - **Geolocalización y rastreo (`@capacitor/geolocation` + `src/app/core/services/geolocation.service.ts`):** lectura puntual (`getCurrentPosition()`) mostrando latitud, longitud y precisión junto al marcador azul (`#2563eb` con borde blanco); rastreo continuo (`watchPosition()`) con cálculo de distancia acumulada, polilínea azul en tiempo real y liberación limpia de escucha (`clearWatch()`).
  - **Mapa interactivo (`leaflet` + OpenStreetMap):** mapa con marcador personalizado del usuario, anillo de precisión GPS, trazado de ruta, marcador/círculo de geocerca, interruptor flotante **Mapa interactivo** para crear o eliminar puntos desde su burbuja y controles flotantes contextuales (**Mi ubicación** y **Ver zona**).
  - **Manejo de permisos y errores (`src/app/core/models/location.model.ts`):** verificación automática al entrar y clasificación explícita de errores (`PERMISSION_DENIED`, `GPS_DISABLED`, `NO_SIGNAL`, `TIMEOUT`, `UNSUPPORTED`) con banner flotante sobre el mapa e historial diagnóstico.
  - **Simulación de geofencing (Fórmula de Haversine):** cálculo de distancia geodésica (`R = 6,371 km`), detección de estado **Dentro / Fuera**, radio configurable (`25 m – 2,000 m`), zonas rápidas, registro de eventos de entrada/salida y simulador interactivo con marcador azul arrastrable (`#3b82f6`).
  - **Sensores de movimiento (`@capacitor/motion` + `src/app/core/services/motion-sensor.service.ts`):** lectura en tiempo real de acelerómetro (`X`, `Y`, `Z`, gravedad y rotación) y orientación/giroscopio (`alpha`, `beta`, `gamma`), más gesto de sacudida configurable para refrescar el GPS.
- **Permisos Android (`android/app/src/main/AndroidManifest.xml`):** `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` y `<uses-feature android:name="android.hardware.location.gps" android:required="false" />`.
- **Verificación (`npm test`):** **26/26 pruebas unitarias aprobadas** (`tests/location.test.mjs`, `tests/connectivity.test.mjs`, `tests/offline-storage.test.mjs`) y compilación Android validada sobre Samsung Galaxy Tab S10 FE (`SM-X520`, Android 17).

### Sincronización y notificaciones móviles

Los turnos y mensajes pendientes permanecen en el dispositivo y se confirman cuando los acepta Supabase. Agenda e Inicio reciben cambios individuales de turnos. Clientes, Tienda e Historial cargan sus datos al abrirse.

En Android, la configuración de notificaciones está en Perfil para clientes y en Ajustes para profesionales. Con el envío habilitado, los avisos de chat permiten responder desde la notificación en Android 7 o posterior. Explorar permite elegir categorías de servicios de forma opcional. Durante el registro, los usuarios pueden elegir un número disponible en Android o escribirlo en el campo de teléfono.

La configuración de Firebase, el despacho y las comprobaciones por tipo de cuenta están en el [manual de operaciones](docs/ops/ADMIN_RUNBOOK.md#notificaciones-android-de-chat-y-turnos).
