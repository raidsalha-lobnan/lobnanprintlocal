package com.lobnanprint.barcodescanner;

import android.Manifest;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;
import android.widget.TextView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Barcode-only HTTPS shell. Login, inventory, accounts and scan processing
 * remain on the audited browser/PWA and authenticated local sync service.
 */
public final class ScannerActivity extends Activity {
    private static final String ACCOUNTING_PATH = "/";
    private static final String SCANNER_PATH = "/barcode-remote.html";
    private static final String DEFAULT_SCANNER =
        "https://lobnanprintlocal.vercel.app/barcode-remote.html";
    private static final int CAMERA_REQUEST = 2109;
    private static final int FILE_PICKER_REQUEST = 7035;
    private WebView browser;
    private PermissionRequest pendingCameraRequest;
    private ValueCallback<Uri[]> filePickerCallback;
    private SharedPreferences preferences;
    private String approvedOrigin;
    private Button accountingModeButton;
    private Button scannerModeButton;
    private ScannerUpdateManager updater;
    private ScannerUpdateManager.Update availableUpdate;
    private TextView appUpdateStatus;
    private Button appUpdateAction;
    private long lastUpdateCheckMs;

    private static String acceptableScannerUrl(String text) {
        try {
            Uri u = Uri.parse(text.trim());
            String scheme = u.getScheme();
            String host = u.getHost();
            if (!"https".equalsIgnoreCase(scheme) || host == null ||
                host.isEmpty() || u.getUserInfo() != null ||
                (u.getPort() != -1 && u.getPort() != 443)) return null;
            String path = u.getPath();
            if (!"/barcode-remote.html".equals(path) &&
                !"/barcode-scanner".equals(path)) return null;
            if (host.contains(" ") || host.contains("/") || host.startsWith("."))return null;
            return u.toString();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String pageOrigin(String url) {
        Uri u = Uri.parse(url);
        return "https://" + u.getHost().toLowerCase();
    }

    private static String withoutPairingCode(String url) {
        Uri u = Uri.parse(url);
        return u.buildUpon().fragment(null).query(null).build().toString();
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(16,47,88));
        getWindow().setNavigationBarColor(Color.rgb(16,47,88));
        preferences = getSharedPreferences("scanner_config", MODE_PRIVATE);
        String saved = acceptableScannerUrl(preferences.getString("scanner_home", DEFAULT_SCANNER));
        String home = saved == null ? DEFAULT_SCANNER : withoutPairingCode(saved);
        approvedOrigin = pageOrigin(home);

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        // Android 15 + targetSdk 35 displays content behind the status bar,
        // navigation bar and display cutout by default. Give the native toolbar
        // and embedded WebView a real safe content area, not a fullscreen overlay.
        // Use the same explicit inset policy on Android 11-14 for consistency.
        // Older Android versions retain their default decor-fitting behavior.
        layout.setBackgroundColor(Color.rgb(16,47,88));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            layout.setOnApplyWindowInsetsListener((view,insets)->{
                Insets safe=insets.getInsetsIgnoringVisibility(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets keyboard=insets.getInsets(WindowInsets.Type.ime());
                // Honor both gesture/3-button navigation and an open keyboard.
                // Insets are recalculated for rotation, screen cutouts and IME changes.
                int bottom=Math.max(safe.bottom,keyboard.bottom);
                view.setPadding(safe.left,safe.top,safe.right,bottom);
                // Keep WebView's IME viewport adjustment available. The WebView
                // sits inside this safe region, so its overlap insets are zero.
                return insets;
            });
        } else {
            // Status/nav bars already exclude the Activity content on API 24-29.
            View decor=getWindow().getDecorView();
            decor.setSystemUiVisibility(decor.getSystemUiVisibility() &
                ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setMinimumHeight(dp(50));
        toolbar.setPadding(dp(8), dp(5), dp(8), dp(5));
        toolbar.setBackgroundColor(Color.rgb(16,47,88));
        toolbar.setGravity(android.view.Gravity.CENTER_VERTICAL);

        TextView title = new TextView(this);
        title.setText("لبنان - المحاسبة والماسح");
        title.setTextColor(Color.WHITE);
        title.setTextSize(15);
        title.setSingleLine(true);
        title.setPadding(12,0,12,0);
        toolbar.addView(title,new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT,1f));

        Button change = toolbarButton("الرابط");
        change.setOnClickListener(v -> showUrlChooser());
        toolbar.addView(change);

        Button scan = toolbarButton("مسح رمز الكاشير");
        scan.setOnClickListener(v -> new IntentIntegrator(this)
            .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt("وجّه الكاميرا نحو رمز الربط الظاهر على الكاشير")
            .setOrientationLocked(false)
            .setBeepEnabled(false)
            .initiateScan());
        toolbar.addView(scan);

        Button reload = toolbarButton("تحديث");
        reload.setOnClickListener(v -> browser.reload());
        toolbar.addView(reload);
        layout.addView(toolbar,new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT));

        // Both modes load the exact same accounting website. The POS page
        // already includes an inline camera scanner that adds items directly
        // to the current invoice. The separate scanner can still pair to
        // another cashier via its trusted-device barcode-only relay.
        LinearLayout modeBar=new LinearLayout(this);
        modeBar.setOrientation(LinearLayout.HORIZONTAL);
        modeBar.setPadding(dp(7),dp(5),dp(7),dp(5));
        modeBar.setBackgroundColor(Color.rgb(235,243,252));
        accountingModeButton=toolbarButton("المحاسبة الكاملة");
        scannerModeButton=toolbarButton("ماسح الهاتف");
        modeBar.addView(accountingModeButton,new LinearLayout.LayoutParams(0,dp(46),1f));
        modeBar.addView(scannerModeButton,new LinearLayout.LayoutParams(0,dp(46),1f));
        accountingModeButton.setOnClickListener(v->openAppMode("accounting"));
        scannerModeButton.setOnClickListener(v->openAppMode("scanner"));
        layout.addView(modeBar,new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT));

        // APK updates are separate from the WebView page refresh action.
        // Keep a visible, user-controlled check/install flow inside the app.
        LinearLayout updateBar=new LinearLayout(this);
        updateBar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        updateBar.setPadding(dp(10),dp(3),dp(10),dp(3));
        updateBar.setBackgroundColor(Color.rgb(231,241,251));
        appUpdateStatus=new TextView(this);
        appUpdateStatus.setText("تحديث التطبيق: البحث عن إصدار رسمي…");
        appUpdateStatus.setTextColor(Color.rgb(24,57,85));
        appUpdateStatus.setTextSize(11);
        updateBar.addView(appUpdateStatus,new LinearLayout.LayoutParams(
            0,ViewGroup.LayoutParams.WRAP_CONTENT,1f));

        appUpdateAction=toolbarButton("فحص التحديث");
        appUpdateAction.setOnClickListener(v->{
            if(availableUpdate!=null){
                final ScannerUpdateManager.Update pending=availableUpdate;
                new AlertDialog.Builder(this)
                    .setTitle("تحديث ماسح لبنان إلى "+pending.version)
                    .setMessage("سيتم تنزيل التحديث والتحقق من توقيعه داخل التطبيق، ثم يطلب Android موافقتك على التثبيت. تأكد من وصول جميع قراءات الباركود المعلقة إلى الكاشير قبل المتابعة.")
                    .setPositiveButton("تحميل وتثبيت",(dialog,which)->
                        updater.downloadAndInstall(pending))
                    .setNegativeButton("إلغاء",null).show();
            }else updater.check(true);
        });
        updateBar.addView(appUpdateAction);
        layout.addView(updateBar,new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT));

        updater=new ScannerUpdateManager(this,new ScannerUpdateManager.Listener(){
            @Override public void available(ScannerUpdateManager.Update update){
                availableUpdate=update;
                appUpdateStatus.setText("تحديث جديد متاح: "+update.version);
                appUpdateAction.setText("تحديث الآن");
            }
            @Override public void status(String message){
                appUpdateStatus.setText(message);
            }
            @Override public void error(String message){
                appUpdateStatus.setText(message);
                Toast.makeText(ScannerActivity.this,message,Toast.LENGTH_LONG).show();
            }
        });

        browser = new WebView(this);
        browser.setBackgroundColor(Color.WHITE);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if(Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        settings.setUserAgentString(settings.getUserAgentString() + " LobnanScannerAndroid/1.0");
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags &
            android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if(!request.isForMainFrame())return false;
                String url=request.getUrl().toString();
                // Account dashboards, reports, cashier and barcode scanner
                // are all first-party paths. External domains remain outside
                // the WebView, and no untrusted URL receives a JS bridge.
                if(isApprovedAppUrl(url))return false;
                try {
                    Intent external = new Intent(Intent.ACTION_VIEW,request.getUrl());
                    external.addCategory(Intent.CATEGORY_BROWSABLE);
                    startActivity(external);
                } catch(ActivityNotFoundException ignored) {}
                return true;
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest permission) {
                runOnUiThread(() -> grantCameraIfAllowed(permission));
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest permission) {
                if(pendingCameraRequest == permission)pendingCameraRequest=null;
            }
            @Override public boolean onShowFileChooser(WebView view,
                    ValueCallback<Uri[]> callback,FileChooserParams params) {
                // User-selected files only. No general storage permission,
                // no app-private file access and no native database export.
                if(filePickerCallback!=null)filePickerCallback.onReceiveValue(null);
                filePickerCallback=callback;
                try {
                    Intent picker=params.createIntent();
                    picker.addCategory(Intent.CATEGORY_OPENABLE);
                    startActivityForResult(picker,FILE_PICKER_REQUEST);
                } catch(Exception ex) {
                    filePickerCallback=null;
                    callback.onReceiveValue(null);
                }
                return true;
            }
        });
        layout.addView(browser,new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,0,1f));
        setContentView(layout);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller=getWindow().getInsetsController();
            if (controller!=null) {
                controller.setSystemBarsAppearance(0,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
            layout.requestApplyInsets();
        }
        String lastMode=preferences.getString("mobile_view_mode","scanner");
        String initial="accounting".equals(lastMode)?approvedOrigin+ACCOUNTING_PATH:home;
        browser.loadUrl(initial);
        lastUpdateCheckMs=System.currentTimeMillis();
        updater.check(false);
        handleSharedUrl(getIntent());
    }

    private void openAppMode(String mode) {
        String path="accounting".equals(mode)?ACCOUNTING_PATH:SCANNER_PATH;
        if(browser==null)return;
        preferences.edit().putString("mobile_view_mode",
            "accounting".equals(mode)?"accounting":"scanner").apply();
        browser.loadUrl(approvedOrigin+path);
    }

    private boolean isApprovedAppUrl(String url) {
        try {
            Uri parsed=Uri.parse(url);
            return "https".equalsIgnoreCase(parsed.getScheme()) &&
                parsed.getUserInfo()==null &&
                (parsed.getPort()==-1||parsed.getPort()==443) &&
                pageOrigin(url).equals(approvedOrigin);
        }catch(Exception ignored){return false;}
    }

    private int dp(float value) {
        return (int)(value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private Button toolbarButton(String text) {
        Button button=new Button(this);
        button.setText(text);
        button.setTextSize(12);
        button.setAllCaps(false);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setMinHeight(dp(40));
        button.setPadding(dp(7),0,dp(7),0);
        return button;
    }

    private void grantCameraIfAllowed(PermissionRequest request) {
        if(request==null)return;
        if(!approvedOrigin.equals(pageOrigin(request.getOrigin().toString()))){
            request.deny();
            return;
        }
        boolean wantsCamera=false;
        for(String resource:request.getResources()){
            if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource))wantsCamera=true;
            else {request.deny();return;}
        }
        if(!wantsCamera){request.deny();return;}
        if(Build.VERSION.SDK_INT>=23&&checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
            pendingCameraRequest=request;
            requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA_REQUEST);
            return;
        }
        request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code!=CAMERA_REQUEST || pendingCameraRequest==null)return;
        PermissionRequest request=pendingCameraRequest;
        pendingCameraRequest=null;
        if(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED)
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
    }

    private void pastePairingLink() {
        ClipboardManager clipboard=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
        ClipData clip=clipboard==null?null:clipboard.getPrimaryClip();
        String pasted=clip!=null&&clip.getItemCount()>0?
            String.valueOf(clip.getItemAt(0).coerceToText(this)):"";
        requestScannerUrl(pasted);
    }

    private void showUrlChooser() {
        EditText text=new EditText(this);
        text.setSingleLine(true);
        text.setText(preferences.getString("scanner_home",DEFAULT_SCANNER));
        new AlertDialog.Builder(this).setTitle("عنوان صفحة الماسح")
            .setMessage("يمكن استخدام نطاق جديد بعد فحص صفحة الماسح والتأكيد. استخدم رابط QR لإعادة الاقتران.")
            .setView(text).setPositiveButton("تحقق وافتح",
                (dialog,button)->requestScannerUrl(text.getText().toString()))
            .setNeutralButton("لصق رابط الربط",(dialog,button)->pastePairingLink())
            .setNegativeButton("إلغاء",null).show();
    }

    private void requestScannerUrl(String text) {
        String valid=acceptableScannerUrl(text);
        if(valid==null){
            new AlertDialog.Builder(this).setMessage("يجب إدخال رابط HTTPS مباشر لصفحة barcode-remote.html أو barcode-scanner.")
                .setPositiveButton("حسنًا",null).show();
            return;
        }
        String destinationOrigin=pageOrigin(valid);
        if(destinationOrigin.equals(approvedOrigin)) {
            preferences.edit().putString("mobile_view_mode","scanner").apply();
            // A fragment-only navigation would keep the previous pairing session in memory.
            Uri target=Uri.parse(valid);
            browser.loadUrl(target.getEncodedFragment()==null ? valid :
                target.buildUpon().appendQueryParameter("launch",java.util.UUID.randomUUID().toString()).build().toString());
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle("تغيير موقع الماسح")
            .setMessage("هل تريد اعتماد هذا النطاق الجديد بعد التحقق من هوية صفحة الماسح؟\n"+destinationOrigin)
            .setPositiveButton("تحقق",(dialog,which)->verifyScannerPage(valid))
            .setNegativeButton("إلغاء",null)
            .show();
    }

    private void verifyScannerPage(String requested) {
        // Verify HTML over HTTPS without sending the one-time QR pairing fragment.
        String probe=withoutPairingCode(requested);
        new Thread(()->{
            boolean verified=false;
            HttpURLConnection connection=null;
            try {
                connection=(HttpURLConnection)new URL(probe).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setRequestProperty("Accept","text/html");
                if(connection.getResponseCode()==200 &&
                   String.valueOf(connection.getContentType()).contains("text/html")) {
                    BufferedReader reader=new BufferedReader(new InputStreamReader(connection.getInputStream()));
                    StringBuilder page=new StringBuilder();
                    String line;
                    while((line=reader.readLine())!=null&&page.length()<80000)page.append(line);
                    verified=page.toString().contains("id=\"remote-barcode-root\"") &&
                        page.toString().contains("/assets/");
                }
            } catch(Exception ignored) { }
            finally{if(connection!=null)connection.disconnect();}
            final boolean accepted=verified;
            runOnUiThread(()->{
                if(isFinishing()||isDestroyed())return;
                if(accepted){
                    approvedOrigin=pageOrigin(requested);
                    preferences.edit().putString("scanner_home",withoutPairingCode(requested)).apply();
                    preferences.edit().putString("mobile_view_mode","scanner").apply();
                    browser.loadUrl(requested);
                } else {
                    new AlertDialog.Builder(this).setTitle("فشل التحقق")
                        .setMessage("هذا الرابط لا يعرض صفحة ماسح معتمدة. لم نغيّر العنوان الحالي.")
                        .setPositiveButton("حسنًا",null).show();
                }
            });
        }).start();
    }

    private void handleSharedUrl(Intent intent) {
        if(intent==null)return;
        if(Intent.ACTION_SEND.equals(intent.getAction())&&
           "text/plain".equals(intent.getType())){
            String shared=intent.getStringExtra(Intent.EXTRA_TEXT);
            if(shared!=null)requestScannerUrl(shared.trim());
        }
    }

    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);
        handleSharedUrl(intent);
    }

    @Override protected void onPause(){super.onPause();if(browser!=null)browser.onPause();}
    @Override protected void onResume(){
        super.onResume();
        if(browser!=null)browser.onResume();
        // Automatically check on open, then no more often than every four hours.
        if(updater!=null&&System.currentTimeMillis()-lastUpdateCheckMs>4L*60*60*1000){
            lastUpdateCheckMs=System.currentTimeMillis();
            updater.check(false);
        }
    }

    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        IntentResult scan=IntentIntegrator.parseActivityResult(requestCode,resultCode,data);
        if(scan!=null){
            String raw=scan.getContents();
            if(raw==null)return;
            String url=acceptableScannerUrl(raw);
            String fragment=url==null ? null : Uri.parse(url).getEncodedFragment();
            if(fragment!=null){
                Uri parameters=Uri.parse("https://scanner.invalid/?"+fragment);
                String pair=parameters.getQueryParameter("pair");
                String api=parameters.getQueryParameter("api");
                if(pair!=null&&!pair.isEmpty()&&api!=null&&api.startsWith("https://")){
                    requestScannerUrl(url);
                    return;
                }
            }
            Toast.makeText(this,"امسح رمز ربط الهاتف من شاشة الكاشير.",Toast.LENGTH_LONG).show();
            return;
        }
        if(requestCode==FILE_PICKER_REQUEST){
            ValueCallback<Uri[]> callback=filePickerCallback;
            filePickerCallback=null;
            if(callback!=null)callback.onReceiveValue(
                WebChromeClient.FileChooserParams.parseResult(resultCode,data));
            return;
        }
        if(requestCode==ScannerUpdateManager.REQUEST_INSTALL_SOURCE&&updater!=null)
            updater.afterInstallPermission();
    }
    @Override public void onBackPressed(){
        if(browser!=null&&browser.canGoBack())browser.goBack();
        else super.onBackPressed();
    }
    @Override protected void onDestroy(){
        if(filePickerCallback!=null){
            filePickerCallback.onReceiveValue(null);
            filePickerCallback=null;
        }
        if(pendingCameraRequest!=null){pendingCameraRequest.deny();pendingCameraRequest=null;}
        if(browser!=null){browser.destroy();browser=null;}
        super.onDestroy();
    }
}
