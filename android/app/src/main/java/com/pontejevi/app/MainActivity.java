package com.pontejevi.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean lastImeVisible = false;
    private int lastImeBottom = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceSettingsPlugin.class);
        registerPlugin(GoogleAccountPickerPlugin.class);
        registerPlugin(LocalNotifyPlugin.class);
        registerPlugin(MobilePushPlugin.class);
        super.onCreate(savedInstanceState);

        final int brandBg = Color.parseColor("#101113");
        getWindow().getDecorView().setBackgroundColor(brandBg);

        WindowInsetsControllerCompat controller =
            WindowCompatHelper.getInsetsController(this);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(brandBg);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                boolean imeVisible =
                    windowInsets.isVisible(WindowInsetsCompat.Type.ime()) || ime.bottom > bars.bottom;
                int bottomPadding = Math.max(bars.bottom, ime.bottom);
                view.setPadding(bars.left, bars.top, bars.right, bottomPadding);

                if (imeVisible != lastImeVisible || ime.bottom != lastImeBottom) {
                    lastImeVisible = imeVisible;
                    lastImeBottom = ime.bottom;
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        final String js =
                            "document.documentElement.classList.toggle('pj-keyboard-open'," + imeVisible + ");"
                            + "window.dispatchEvent(new CustomEvent('pj-keyboard-change',{detail:{visible:"
                            + imeVisible + ",height:" + ime.bottom + "}}));";
                        getBridge().getWebView().post(() -> {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().evaluateJavascript(js, null);
                            }
                        });
                    }
                }
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        MobileMessagingService.foreground = true;
    }

    @Override
    public void onPause() {
        MobileMessagingService.foreground = false;
        super.onPause();
    }

    private static final class WindowCompatHelper {
        static WindowInsetsControllerCompat getInsetsController(MainActivity activity) {
            return androidx.core.view.WindowCompat.getInsetsController(
                activity.getWindow(),
                activity.getWindow().getDecorView()
            );
        }
    }
}
