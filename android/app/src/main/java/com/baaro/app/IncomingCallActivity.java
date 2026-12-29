package com.baaro.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.Animation;
import android.view.animation.ScaleAnimation;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Écran d'appel entrant, affiché même téléphone verrouillé. */
public class IncomingCallActivity extends Activity {
    private static volatile IncomingCallActivity current;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean actionHandled;
    private String shownCallId;

    /** Ferme l'écran d'appel si c'est celui de cet appel (appelant raccroché, appel annulé). */
    static void dismiss(String callId) {
        final IncomingCallActivity activity = current;
        if (activity == null) return;
        if (callId != null && !callId.equals(activity.shownCallId)) return;
        activity.runOnUiThread(activity::finish);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = this;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
        shownCallId = callId;
        if (action != null) { answer(callId, action, intent.getBooleanExtra("video", false)); return; }

        String name = intent.getStringExtra("name");
        if (name == null || name.trim().isEmpty()) name = "BAARO";
        boolean video = intent.getBooleanExtra("video", false);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { Color.parseColor("#1a2338"), Color.parseColor("#070b14") }));
        root.setPadding(dp(24), dp(72), dp(24), dp(56));

        root.addView(text(video ? "Appel vidéo entrant" : "Appel vocal entrant", 16, "#D9AE52"));

        TextView avatar = text(name.trim().substring(0, name.trim().offsetByCodePoints(0, 1)).toUpperCase(), 48, "#F5F3EF");
        avatar.setBackground(circle("#2a3550"));
        LinearLayout.LayoutParams avatarParams = new LinearLayout.LayoutParams(dp(128), dp(128));
        avatarParams.topMargin = dp(48);
        avatarParams.bottomMargin = dp(24);
        root.addView(avatar, avatarParams);
        ScaleAnimation pulse = new ScaleAnimation(1f, 1.07f, 1f, 1.07f,
            Animation.RELATIVE_TO_SELF, 0.5f, Animation.RELATIVE_TO_SELF, 0.5f);
        pulse.setDuration(900);
        pulse.setRepeatCount(Animation.INFINITE);
        pulse.setRepeatMode(Animation.REVERSE);
        avatar.startAnimation(pulse);

        root.addView(text(name, 30, "#F5F3EF"));
        root.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1f));

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.addView(action("Refuser", "#dc2626", android.R.drawable.ic_menu_close_clear_cancel, callId, "reject", video),
            new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        actions.addView(action("Accepter", "#16a34a", android.R.drawable.sym_action_call, callId, "accept", video),
            new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(actions, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        setContentView(root);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::finish, 45_000);
    }

    private TextView text(String value, int size, String color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(Color.parseColor(color));
        view.setGravity(Gravity.CENTER);
        return view;
    }

    private GradientDrawable circle(String color) {
        GradientDrawable shape = new GradientDrawable();
        shape.setShape(GradientDrawable.OVAL);
        shape.setColor(Color.parseColor(color));
        return shape;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private LinearLayout action(String label, String color, int icon, String callId, String action, boolean video) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageButton button = new ImageButton(this);
        button.setImageResource(icon);
        button.setColorFilter(Color.WHITE);
        button.setBackground(circle(color));
        button.setContentDescription(label);
        button.setOnClickListener(v -> answer(callId, action, video));
        column.addView(button, new LinearLayout.LayoutParams(dp(76), dp(76)));
        TextView caption = text(label, 14, "#F5F3EF");
        caption.setPadding(0, dp(10), 0, 0);
        column.addView(caption);
        return column;
    }

    private void answer(String callId, String action, boolean video) {
        if (actionHandled || ("accept".equals(action) == false && "reject".equals(action) == false)) return;
        actionHandled = true;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(BaaroMessagingService.INCOMING_ID);
        BaaroCallPlugin.setPending(callId, action);
        if (Build.VERSION.SDK_INT >= 26) {
            KeyguardManager keyguard = getSystemService(KeyguardManager.class);
            if (keyguard != null) keyguard.requestDismissKeyguard(this, null);
        }
        Uri link = Uri.parse("com.baaro.app://call?open=call&call_id=" + Uri.encode(callId)
            + "&action=" + Uri.encode(action)
            + "&call_type=" + (video ? "video" : "voice"));
        startActivity(new Intent(Intent.ACTION_VIEW, link, this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }

    @Override
    protected void onDestroy() {
        if (current == this) current = null;
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
