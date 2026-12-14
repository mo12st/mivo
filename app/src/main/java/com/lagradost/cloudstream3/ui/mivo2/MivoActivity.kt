/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mivo2

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.CommonActivity
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.mvvm.ioSafe
import com.lagradost.cloudstream3.plugins.MiraFirstRun
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.DataStoreHelper.Account

/**
 * Entry point of the new Mivo Android UI. Hosts the Compose shell only; all data
 * comes from the existing provider/plugin internals the shell talks to, and the
 * manifest wiring (launcher intent) is a separate step.
 */
class MivoActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CommonActivity.init(this)
        // Default account without old account-select UI; explicit account
        // intents still route to the old activity via manifest declaration.
        val account = DataStoreHelper.accounts.firstOrNull { it.keyIndex == DataStoreHelper.selectedKeyIndex 
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLink(intent)
    }

    private fun handleDeepLink(intent: Intent?) {
        val data = intent?.dataString ?: return
        // Repository/search/player deep links are handled by existing engine
        // entry in MainActivity; forward so they keep working.
        if (data.startsWith("cloudstream") || data.startsWith("csshare") || data.contains("cs.repo")) {
            startActivity(Intent(this, MainActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                setData(intent.data)
            })
        }
    }
}
            ?: Account(keyIndex = 0, name = "Mivo", defaultImageIndex = 0)
        DataStoreHelper.setAccount(account, showToast = false)
        // Plugin/sources engine bootstrap only (no old UI).
        MiraFirstRun.start(application)
        ioSafe {
            APIHolder.initAll()
            DataStoreHelper.currentHomePage?.let { homeApi ->
                MainActivity.mainPluginsLoadedEvent.invoke(
                    PluginManager.loadSinglePlugin(this@MivoActivity, homeApi)
                )
            }
            ioSafe {
                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllOnlinePlugins(this@MivoActivity)
                MainActivity.afterPluginsLoadedEvent.invoke(true)
            }
            ioSafe {
                PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_loadAllLocalPlugins(this@MivoActivity, false)
                MainActivity.afterPluginsLoadedEvent.invoke(true)
            }
        }
        handleDeepLink(intent)
        enableEdgeToEdge()
        setContent {
            MivoTheme2 {
                MivoShell()
            }
        }
    }
}
