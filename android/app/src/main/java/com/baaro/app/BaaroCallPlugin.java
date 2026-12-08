package com.baaro.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BaaroCall")
public class BaaroCallPlugin extends Plugin {
    private static String pendingId;
    private static String pendingAction;

    static synchronized void setPending(String callId, String action) {
        pendingId = callId;
        pendingAction = action;
    }

    /** Renvoie (une seule fois) le choix fait sur l'écran d'appel natif. */
    @PluginMethod
    public void consumeAction(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (BaaroCallPlugin.class) {
            if (pendingId != null && pendingId.equals(call.getString("callId"))) {
                result.put("action", pendingAction);
                setPending(null, null);
            }
        }
        NotificationManager manager =
            (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(BaaroMessagingService.INCOMING_ID);
        call.resolve(result);
    }

    @PluginMethod
    public void startOngoing(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            call.reject("Micro non autorisé.");
            return;
        }
        try {
            ContextCompat.startForegroundService(getContext(),
                new Intent(getContext(), BaaroCallService.class)
                    .putExtra("video", call.getBoolean("video", false)));
            call.resolve();
        } catch (Exception error) {
            call.reject("Service d'appel impossible.", error);
        }
    }

    @PluginMethod
    public void stopOngoing(PluginCall call) {
        getContext().stopService(new Intent(getContext(), BaaroCallService.class));
        call.resolve();
    }
}
