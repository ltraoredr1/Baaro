package com.baaro.app;

import android.Manifest;
import android.app.ActivityManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Autorisations Android de BAARO : état réel (notifications, appels, caméra, micro,
 * installation des mises à jour) et accès direct à l'écran de réglages concerné.
 * Android ne redemande pas une autorisation refusée deux fois : seul ce chemin reste.
 */
@CapacitorPlugin(name = "BaaroSystem")
public class BaaroSystemPlugin extends Plugin {

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context context = getContext();
        NotificationManager manager = context.getSystemService(NotificationManager.class);

        boolean callsChannel = true;
        if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            NotificationChannel channel = manager.getNotificationChannel(BaaroMessagingService.CHANNEL);
            callsChannel = channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }

        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= 34 && manager != null) {
            fullScreen = manager.canUseFullScreenIntent();
        }

        // Canaux coupés un par un dans Android : l'app reste « autorisée » mais muette.
        JSArray blocked = new JSArray();
        if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            for (NotificationChannel channel : manager.getNotificationChannels()) {
                if (channel.getImportance() == NotificationManager.IMPORTANCE_NONE) blocked.put(channel.getId());
            }
        }

        // « Restreint » en arrière-plan : Android retarde ou bloque les alertes.
        boolean restricted = false;
        if (Build.VERSION.SDK_INT >= 28) {
            ActivityManager activity = context.getSystemService(ActivityManager.class);
            restricted = activity != null && activity.isBackgroundRestricted();
        }

        JSObject result = new JSObject();
        result.put("blockedChannels", blocked);
        result.put("backgroundRestricted", restricted);
        result.put("sdk", Build.VERSION.SDK_INT);
        result.put("notifications", NotificationManagerCompat.from(context).areNotificationsEnabled());
        result.put("callsChannel", callsChannel);
        result.put("fullScreenIntent", fullScreen);
        result.put("camera", granted(Manifest.permission.CAMERA));
        result.put("microphone", granted(Manifest.permission.RECORD_AUDIO));
        result.put("installPackages",
            Build.VERSION.SDK_INT < 26 || context.getPackageManager().canRequestPackageInstalls());
        call.resolve(result);
    }

    /** target : app | notifications | calls | channel | fullscreen | install. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Context context = getContext();
        String packageName = context.getPackageName();
        String target = call.getString("target", "app");
        Intent intent;

        switch (target == null ? "app" : target) {
            case "notifications":
                intent = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    : appDetails(packageName);
                break;
            case "channel":
                String channelId = call.getString("channelId", "");
                intent = Build.VERSION.SDK_INT >= 26 && channelId != null && channelId.startsWith("baaro_notifications_")
                    ? new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                        .putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
                    : appDetails(packageName);
                break;
            case "calls":
                if (Build.VERSION.SDK_INT >= 26) {
                    NotificationManager manager = context.getSystemService(NotificationManager.class);
                    BaaroMessagingService.ensureCallChannel(manager);
                    intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                        .putExtra(Settings.EXTRA_CHANNEL_ID, BaaroMessagingService.CHANNEL);
                } else {
                    intent = appDetails(packageName);
                }
                break;
            case "fullscreen":
                intent = Build.VERSION.SDK_INT >= 34
                    ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                        Uri.parse("package:" + packageName))
                    : appDetails(packageName);
                break;
            case "install":
                intent = Build.VERSION.SDK_INT >= 26
                    ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + packageName))
                    : appDetails(packageName);
                break;
            default:
                intent = appDetails(packageName);
                break;
        }

        try {
            context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (ActivityNotFoundException error) {
            try {
                context.startActivity(appDetails(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
            } catch (Exception fallbackError) {
                call.reject("Réglages Android indisponibles.", fallbackError);
            }
        }
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    private Intent appDetails(String packageName) {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName));
    }
}
