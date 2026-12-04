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
- **Mi perfil (`/client/profile`):** edición de datos personales (nombre, correo, teléfono y nota habitual), cambio rápido de cuenta y cierre de sesión.

### Flujo del Barbero (`/pro/*`)
- **Turnos del día (`/pro/queue`):** métricas operativas del día, control de silla activa, lista de turnos en espera con botón directo **LLAMAR**, swipe bidireccional (derecha para editar, izquierda para borrar con deshacer) y long-press para acciones rápidas.
- **Mis servicios (`/pro/services`):** formulario con etiquetas claras por campo para agregar servicios, interruptor para pausar o activar, y edición o eliminación directa, por swipe bidireccional o con presión fija contextual.
- **Perfil Pro (`/pro/settings`):** edición completa del perfil del barbero, modalidad (barbería o independiente), sector, silla, especialidad y horario laboral.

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

## AP4: conectividad y modo offline

Para probarlo en Android, abre la aplicación con WiFi y activa el modo avión.
Crea una cita y comprueba que aparezca como «Guardado local». Al volver el
WiFi, la aplicación procesa el cambio automáticamente en un destino local de
prueba y muestra el resultado en el banner.

- [Detector de red](src/app/core/services/network.service.ts)
- [Indicador de conexión](src/app/shared/components/network-banner/)
- [Guardado local y cola de cambios](src/app/core/services/offline-storage.service.ts)
- [Inicio de la sincronización](src/app/core/services/barbershop-store.service.ts)
