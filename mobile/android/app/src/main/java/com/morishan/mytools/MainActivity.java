package com.morishan.mytools;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Otherwise the web view flashes white between pages in dark mode
        bridge.getWebView().setBackgroundColor(getColor(R.color.page));
    }
}
