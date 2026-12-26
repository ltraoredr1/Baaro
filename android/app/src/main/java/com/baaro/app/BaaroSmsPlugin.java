package com.baaro.app;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.telephony.SmsManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.regex.Pattern;

/**
 * Mode Zéro Data : envoi d'un SMS classique depuis l'interface BAARO quand il n'y a pas de data.
 * Envoi uniquement (SEND_SMS). Aucune lecture des SMS de l'utilisateur.
 */
@CapacitorPlugin(
    name = "BaaroSms",
    permissions = {
        @Permission(strings = { Manifest.permission.SEND_SMS }, alias = "sms")
    }
)
public class BaaroSmsPlugin extends Plugin {

    // Garde-fous côté natif : ils s'appliquent même si le code JavaScript de l'app
    // était détourné (XSS). Un SMS vers un numéro surtaxé ne doit pas être possible en masse.
    private static final String GUARD_PREFS = "baaro_sms_guard";
    private static final String KEY_SENT_LOG = "sent_log"; // "timestamp|numero" séparés par des ;
    private static final long HOUR_MS = 60L * 60L * 1000L;
    private static final long DAY_MS = 24L * HOUR_MS;
    private static final int MAX_PER_HOUR = 10;
    private static final int MAX_PER_DAY = 30;
    private static final int MAX_PER_RECIPIENT_PER_HOUR = 3;
    private static final int MAX_BODY_CHARS = 450;
    private static final String BODY_PREFIX = "BAARO: ";
    // Numéro international : 7 à 15 chiffres, premier chiffre non nul. Les numéros courts
    // (3 à 6 chiffres : codes services / surtaxés) sont refusés.
    private static final Pattern PHONE = Pattern.compile("^\\+?[1-9][0-9]{6,14}$");

    private final Object guardLock = new Object();

    /** Vérifie les limites et enregistre l'envoi. Renvoie null si OK, sinon le motif du refus. */
    private String checkAndRecord(String number) {
        synchronized (guardLock) {
            SharedPreferences prefs = getContext().getSharedPreferences(GUARD_PREFS, Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            String raw = prefs.getString(KEY_SENT_LOG, "");
            StringBuilder kept = new StringBuilder();
            int hour = 0;
            int day = 0;
            int recipientHour = 0;
            if (raw != null && !raw.isEmpty()) {
                for (String entry : raw.split(";")) {
                    int sep = entry.indexOf('|');
                    if (sep <= 0) continue;
                    long ts;
                    try {
                        ts = Long.parseLong(entry.substring(0, sep));
                    } catch (NumberFormatException e) {
                        continue;
                    }
                    long age = now - ts;
                    if (age < 0 || age > DAY_MS) continue;
                    day++;
                    if (age <= HOUR_MS) {
                        hour++;
                        // replace : les anciennes entrées étaient enregistrées avec le « + ».
                        if (entry.substring(sep + 1).replace("+", "").equals(number)) recipientHour++;
                    }
                    if (kept.length() > 0) kept.append(';');
                    kept.append(entry);
                }
            }
            if (hour >= MAX_PER_HOUR || day >= MAX_PER_DAY) {
                return "Limite d'envoi de SMS atteinte, réessaie plus tard";
            }
            if (recipientHour >= MAX_PER_RECIPIENT_PER_HOUR) {
                return "Trop de SMS vers ce numéro, réessaie plus tard";
            }
            if (kept.length() > 0) kept.append(';');
            kept.append(now).append('|').append(number);
            prefs.edit().putString(KEY_SENT_LOG, kept.toString()).apply();
            return null;
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        boolean hasTelephony = getContext().getPackageManager()
            .hasSystemFeature(android.content.pm.PackageManager.FEATURE_TELEPHONY);
        JSObject res = new JSObject();
        res.put("available", hasTelephony);
        res.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(res);
    }

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermissionCallback");
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(res);
    }

    @PluginMethod
    public void send(PluginCall call) {
        String to = call.getString("to");
        String body = call.getString("body");
        if (to == null || to.trim().isEmpty() || body == null || body.trim().isEmpty()) {
            call.reject("Numéro ou texte manquant");
            return;
        }
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("Permission SMS non accordée");
            return;
        }

        // Numéro : on nettoie les séparateurs puis on exige un format international valide.
        to = to.replaceAll("[\\s\\-().]", "");
        if (!PHONE.matcher(to).matches()) {
            call.reject("Numéro de téléphone invalide");
            return;
        }

        // Texte : préfixe BAARO imposé et longueur plafonnée (3 segments SMS au plus).
        if (!body.startsWith(BODY_PREFIX)) {
            body = BODY_PREFIX + body;
        }
        if (body.length() > MAX_BODY_CHARS) {
            body = body.substring(0, MAX_BODY_CHARS);
        }

        try {
            SmsManager sms;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                sms = getContext().getSystemService(SmsManager.class);
            } else {
                sms = SmsManager.getDefault();
            }
            if (sms == null) {
                call.reject("SMS indisponible sur cet appareil");
                return;
            }
            ArrayList<String> parts = sms.divideMessage(body);
            if (parts == null || parts.isEmpty()) {
                call.reject("Impossible de découper le SMS.");
                return;
            }
            if (parts.size() > 3) {
                call.reject("Texte trop long : 3 SMS maximum par envoi.");
                return;
            }

            // Le quota n'est consommé qu'après validation du nombre réel de segments.
            // « +223… » et « 223… » désignent le même destinataire pour la limite.
            String refusal = checkAndRecord(to.startsWith("+") ? to.substring(1) : to);
            if (refusal != null) {
                call.reject(refusal);
                return;
            }

            if (parts.size() > 1) {
                sms.sendMultipartTextMessage(to, null, parts, null, null);
            } else {
                sms.sendTextMessage(to, null, body, null, null);
            }
            JSObject res = new JSObject();
            res.put("sent", true);
            res.put("parts", parts.size());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Envoi SMS impossible: " + e.getMessage());
        }
    }
}
