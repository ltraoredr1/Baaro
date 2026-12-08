package com.baaro.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Écran d'appel entrant, affiché même téléphone verrouillé. */
public class IncomingCallActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        show(intent);
    }

    private void show(Intent intent) {
        String callId = intent.getStringExtra("callId");
        String action = intent.getStringExtra("action");
        if (callId == null) { finish(); return; }
        if (action != null) { answer(callId, action); return; }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.parseColor("#0b1220"));
        root.addView(text(intent.getStringExtra("name"), 30));
        root.addView(text(intent.getBooleanExtra("video", false) ? "Appel vidéo entrant" : "Appel vocal entrant", 18));
        root.addView(button("Accepter", "#16a34a", callId, "accept"));
        root.addView(button("Refuser", "#dc2626", callId, "reject"));
        setContentView(root);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::finish, 45_000);
    }

    private TextView text(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        view.setPadding(32, 16, 32, 16);
        return view;
    }

    private Button button(String label, String color, String callId, String action) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextColor(Color.WHITE);
        button.setBackgroundColor(Color.parseColor(color));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(600, 160);
        params.topMargin = 48;
        button.setLayoutParams(params);
        button.setOnClickListener(v -> answer(callId, action));
        return button;
    }

    private void answer(String callId, String action) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(BaaroMessagingService.INCOMING_ID);
        BaaroCallPlugin.setPending(callId, action);
        if (Build.VERSION.SDK_INT >= 26) {
            KeyguardManager keyguard = getSystemService(KeyguardManager.class);
            if (keyguard != null) keyguard.requestDismissKeyguard(this, null);
        }
        Uri link = Uri.parse("com.baaro.app://call?open=call&call_id=" + Uri.encode(callId));
        startActivity(new Intent(Intent.ACTION_VIEW, link, this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
