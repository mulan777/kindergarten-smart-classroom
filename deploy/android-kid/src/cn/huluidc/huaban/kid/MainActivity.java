package cn.huluidc.huaban.kid;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final String BASE_URL = "https://huaban.huluidc.com/kid/";
    private static final String APP_VERSION = "2.0";

    private WebView webView;
    private FrameLayout splashOverlay;
    private LinearLayout offlineOverlay;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ConnectivityManager.NetworkCallback networkCallback;

    private boolean mainFrameFailed = false;
    private long lastBackAt = 0L;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        applyImmersiveFullscreen();

        // 绑定华为/安卓平板物理音量键始终调节“媒体音量”(STREAM_MUSIC)
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        ensureMediaAudioReady(true);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0F2A1F"));

        // 1. 核心硬件加速原生 WebView（无 Capacitor captureInput 触摸劫持！）
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0F2A1F"));
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        // 关键修复：原生放开 WebView 媒体自动播放手势限制，语音与木钉音效 100% 放行！
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        // 锁定字体缩放 100%，防止华为平板系统“大字体”撑乱游戏布局
        ws.setTextZoom(100);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        if (Build.VERSION.SDK_INT >= 26) {
            ws.setSafeBrowsingEnabled(false);
        }
        ws.setUserAgentString(ws.getUserAgentString() + " HuabanKidAPK/" + APP_VERSION);

        webView.addJavascriptInterface(new NativeBridge(), "HuabanNative");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            request.grant(request.getResources());
                        } catch (Throwable ignored) {
                        }
                    }
                });
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    String scheme = request.getUrl().getScheme();
                    if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                        return false;
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (!mainFrameFailed) {
                    offlineOverlay.setVisibility(View.GONE);
                    hideSplashSmoothly();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    mainFrameFailed = true;
                    splashOverlay.setVisibility(View.GONE);
                    offlineOverlay.setVisibility(View.VISIBLE);
                    scheduleAutoReconnect();
                }
            }
        });

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 2. 离线重连提示层
        offlineOverlay = buildOfflineOverlay();
        offlineOverlay.setVisibility(View.GONE);
        root.addView(offlineOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // 3. 启动封面层
        splashOverlay = buildSplashOverlay();
        root.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);
        registerNetworkWatcher();

        // 每次冷启动自动清理旧 HTTP 网页缓存（完全保留 localStorage 里的 1-8 号平板编号！）并加载最新版
        loadFreshPage(true);
    }

    private FrameLayout buildSplashOverlay() {
        FrameLayout box = new FrameLayout(this);
        box.setBackgroundColor(Color.parseColor("#79B65C"));
        ImageView img = new ImageView(this);
        img.setImageResource(R.drawable.splash);
        img.setScaleType(ImageView.ScaleType.FIT_CENTER);
        box.addView(img, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
        ));
        return box;
    }

    private LinearLayout buildOfflineOverlay() {
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        wrap.setGravity(Gravity.CENTER);
        wrap.setBackgroundColor(Color.parseColor("#0F2A1F"));
        int pad = dp(28);
        wrap.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("正在连接《占地盘》课堂服务器…");
        title.setTextColor(Color.parseColor("#EAF5EE"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        wrap.addView(title);

        TextView sub = new TextView(this);
        sub.setText("请确认平板已连上教室 Wi-Fi，网络恢复后会自动进入，或点下方按钮立即刷新重连。");
        sub.setTextColor(Color.parseColor("#A8C4B4"));
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(12);
        subLp.bottomMargin = dp(24);
        wrap.addView(sub, subLp);

        Button retryBtn = new Button(this);
        retryBtn.setText("立即刷新连接");
        retryBtn.setAllCaps(false);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        retryBtn.setTypeface(Typeface.DEFAULT_BOLD);
        retryBtn.setTextColor(Color.parseColor("#06210F"));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#2FBF71"));
        bg.setCornerRadius(dp(28));
        retryBtn.setBackground(bg);
        retryBtn.setPadding(dp(32), dp(12), dp(32), dp(12));
        retryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                loadFreshPage(true);
            }
        });
        wrap.addView(retryBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        return wrap;
    }

    private void hideSplashSmoothly() {
        if (splashOverlay == null || splashOverlay.getVisibility() != View.VISIBLE) return;
        splashOverlay.animate()
                .alpha(0f)
                .setDuration(260)
                .withEndAction(new Runnable() {
                    @Override
                    public void run() {
                        splashOverlay.setVisibility(View.GONE);
                        splashOverlay.setAlpha(1f);
                    }
                })
                .start();
    }

    private void loadFreshPage(boolean clearHttpCache) {
        if (webView == null) return;
        mainFrameFailed = false;
        offlineOverlay.setVisibility(View.GONE);
        if (clearHttpCache) {
            try {
                webView.clearCache(true);
            } catch (Throwable ignored) {
            }
        }
        String target = BASE_URL + "?apk=" + APP_VERSION + "&_t=" + System.currentTimeMillis();
        webView.loadUrl(target);
    }

    private void scheduleAutoReconnect() {
        mainHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (isFinishing() || offlineOverlay == null || offlineOverlay.getVisibility() != View.VISIBLE) {
                    return;
                }
                loadFreshPage(false);
            }
        }, 4500);
    }

    private void registerNetworkWatcher() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    mainHandler.post(new Runnable() {
                        @Override
                        public void run() {
                            if (offlineOverlay != null && offlineOverlay.getVisibility() == View.VISIBLE) {
                                loadFreshPage(true);
                            }
                        }
                    });
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Throwable ignored) {
        }
    }

    private void ensureMediaAudioReady(boolean warnIfZero) {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                AudioFocusRequest req = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .build();
                am.requestAudioFocus(req);
            } else {
                am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            if (warnIfZero && am.getStreamVolume(AudioManager.STREAM_MUSIC) == 0) {
                Toast.makeText(this, "提示：平板当前媒体音量为 0，请按音量+键调大声音哦", Toast.LENGTH_LONG).show();
            }
        } catch (Throwable ignored) {
        }
    }

    private void applyImmersiveFullscreen() {
        try {
            View decor = getWindow().getDecorView();
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
            );
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyImmersiveFullscreen();
        ensureMediaAudioReady(false);
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    /**
     * 防止小朋友在华为平板边缘拖插钉时误触侧滑退出：
     * - 侧滑 1 次：仅轻提示，不退出游戏
     * - 2.5 秒内连续侧滑 2 次：弹出老师快捷菜单（一键清缓存刷新最新画面 / 呼出系统媒体音量条 / 退出应用）
     */
    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBackAt > 2500L) {
            lastBackAt = now;
            Toast.makeText(this, "再滑一次打开老师菜单（刷新最新画面 / 音量 / 退出）", Toast.LENGTH_SHORT).show();
            return;
        }
        lastBackAt = 0L;
        showTeacherDialog();
    }

    private void showTeacherDialog() {
        new AlertDialog.Builder(this)
                .setTitle("占地盘·平板端 (v" + APP_VERSION + ")")
                .setMessage("清缓存刷新不会丢失本机设定的 1–8 号平板编号。")
                .setPositiveButton("🔄 刷新最新画面", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        Toast.makeText(MainActivity.this, "正在拉取最新画面…", Toast.LENGTH_SHORT).show();
                        loadFreshPage(true);
                        applyImmersiveFullscreen();
                    }
                })
                .setNeutralButton("🔊 调节媒体音量", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        try {
                            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                            if (am != null) {
                                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_SAME, AudioManager.FLAG_SHOW_UI);
                            }
                        } catch (Throwable ignored) {
                        }
                        applyImmersiveFullscreen();
                    }
                })
                .setNegativeButton("🚪 退出应用", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        finish();
                    }
                })
                .setOnDismissListener(new DialogInterface.OnDismissListener() {
                    @Override
                    public void onDismiss(DialogInterface dialog) {
                        applyImmersiveFullscreen();
                    }
                })
                .show();
    }

    @Override
    protected void onDestroy() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && networkCallback != null) {
                cm.unregisterNetworkCallback(networkCallback);
            }
        } catch (Throwable ignored) {
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()
        ));
    }

    private class NativeBridge {
        @JavascriptInterface
        public void reloadFresh() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(MainActivity.this, "正在刷新到最新版本…", Toast.LENGTH_SHORT).show();
                    loadFreshPage(true);
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            return APP_VERSION;
        }
    }
}
