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
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PonteJeviNfcPlugin.class);
        registerPlugin(PonteJeviBleServerPlugin.class);
        registerPlugin(PonteJeviWifiDirectPlugin.class);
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
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }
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
