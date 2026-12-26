package com.baaro.app;

import android.Manifest;
import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "BaaroCallAudio", permissions = {
    @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
    @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
    @Permission(strings = { Manifest.permission.BLUETOOTH_CONNECT }, alias = "bluetooth")
})
public class BaaroCallAudioPlugin extends Plugin {
    private AudioManager audioManager;
    private AudioManager audio() {
        if (audioManager == null) audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        return audioManager;
    }

    @PluginMethod
    public void requestCallPermissions(PluginCall call) {
        boolean video = call.getBoolean("video", false);
        if (getPermissionState("microphone") == PermissionState.GRANTED &&
            (!video || getPermissionState("camera") == PermissionState.GRANTED)) {
            JSObject result = new JSObject(); result.put("microphone", true); result.put("camera", !video || getPermissionState("camera") == PermissionState.GRANTED); call.resolve(result); return;
        }
        boolean bt = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED;
        if (video && bt) requestPermissionForAliases(new String[] { "microphone", "camera", "bluetooth" }, call, "callPermissionsCallback");
        else if (video) requestPermissionForAliases(new String[] { "microphone", "camera" }, call, "callPermissionsCallback");
        else if (bt) requestPermissionForAliases(new String[] { "microphone", "bluetooth" }, call, "callPermissionsCallback");
        else requestPermissionForAlias("microphone", call, "callPermissionsCallback");
    }

    @PermissionCallback
    private void callPermissionsCallback(PluginCall call) {
        boolean mic = getPermissionState("microphone") == PermissionState.GRANTED;
        boolean camera = getPermissionState("camera") == PermissionState.GRANTED;
        JSObject result = new JSObject(); result.put("microphone", mic); result.put("camera", camera);
        if (!mic || (call.getBoolean("video", false) && !camera)) { call.reject("Autorisation micro/caméra refusée. Autorise BAARO dans les paramètres Android."); return; }
        call.resolve(result);
    }

    @PluginMethod
    public void prepareCallAudio(PluginCall call) {
        AudioManager manager = audio();
        if (manager == null) {
            call.reject("Gestion audio Android indisponible.");
            return;
        }
        try {
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            int result = manager.requestAudioFocus(
                focusListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
            );
            if (result != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                manager.setMode(AudioManager.MODE_NORMAL);
                call.reject("Impossible de réserver le canal audio pour l'appel.");
                return;
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Préparation audio impossible.", error);
        }
    }

    private final AudioManager.OnAudioFocusChangeListener focusListener =
        focusChange -> { };

    @PluginMethod
    public void setSpeakerphone(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false); AudioManager manager = audio();
        if (manager == null) { call.reject("Gestion audio Android indisponible."); return; }
        try {
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AudioDeviceInfo target = null;
                for (AudioDeviceInfo device : manager.getAvailableCommunicationDevices()) {
                    int type = device.getType();
                    if (enabled && type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) { target = device; break; }
                    if (!enabled && type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) { target = device; break; }
                }
                if (enabled) {
                    if (target == null) { call.reject("Haut-parleur indisponible."); return; }
                    if (!manager.setCommunicationDevice(target)) { call.reject("Android n'a pas accepté cette sortie audio."); return; }
                } else {
                    // Ne pas imposer l'écouteur interne : Android doit pouvoir
                    // reprendre le casque Bluetooth/filaire ou sa sortie par défaut.
                    manager.clearCommunicationDevice();
                }
            } else manager.setSpeakerphoneOn(enabled);
            BaaroCallService.setSpeaker(enabled);
            JSObject result = new JSObject(); result.put("speakerphone", enabled); call.resolve(result);
        } catch (Exception error) { call.reject("Changement de sortie audio impossible.", error); }
    }

    @PluginMethod
    public void resetAudioRoute(PluginCall call) {
        try {
            releaseAudio(audio());
            call.resolve();
        } catch (Exception error) { call.reject("Réinitialisation audio impossible.", error); }
    }

    private void releaseAudio(AudioManager manager) {
        BaaroCallService.setSpeaker(false);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            manager.clearCommunicationDevice();
        } else {
            manager.setSpeakerphoneOn(false);
        }
        manager.abandonAudioFocus(focusListener);
        manager.setMode(AudioManager.MODE_NORMAL);
    }

    /** Appli fermée en plein appel : le téléphone ne doit pas rester en mode appel. */
    @Override
    protected void handleOnDestroy() {
        try {
            releaseAudio(audioManager);
        } catch (Exception ignored) {
            // fermeture : rien d'autre à faire
        }
        super.handleOnDestroy();
    }
}
