/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.plugins

import android.app.Application
import android.content.Context
import android.util.Log
import com.lagradost.cloudstream3.CommonActivity
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * The one place a first run happens.
 *
 * It is application-scoped on purpose. The install outlives any screen: rotating the phone, opening
 * a second activity or leaving the app must not cancel it or hand a destroyed Activity to the
 * plugin manager, and two activities starting at once must not both run it. Everything here is
 * keyed on the application, guarded by a mutex, and every step records its own progress so a
 * failure is retried on the next launch and a success is never repeated.
 */
object MiraFirstRun {
    private const val TAG = "MiraBootstrap"

    private const val PREFS = "mira_first_run"
    private const val REPO_SEEDED = "repo_seeded"
    private const val DEFAULT_PLUGINS_DONE = "default_plugins_done"
    private const val PROVIDERS_DONE = "starter_providers_done"
    private const val REPOSITORIES_SEEN = "repositories_seen"

    /** The repository Mivo adds for him. */
    const val MEGA_REPO_URL =
        "cloudstreamrepo://raw.githubusercontent.com/self-similarity/MegaRepo/builds/repo.json"

    /** Only rebuild the screen this soon after launch, when nothing of the person's is on it. */
    private const val REBUILD_WINDOW_MS = 120_000L

    private val processStartedAt = System.currentTimeMillis()

    /** How long the whole fill may keep looking for repositories that are still arriving. */
    private const val INSTALL_BUDGET_MS = 90_000L

    /** Two rounds is enough when the second one finds nothing; more is a fetch per repository. */
    private const val MAX_ROUNDS = 4

    /** No single extension may take more than this share of the cap. */
    private const val MAX_PLUGIN_BYTES = 4L * 1024L * 1024L

    /** Past this many repositories the list is whole, and waiting for more buys nothing. */
    private const val ENOUGH_REPOSITORIES = 30

    /** Half-second polls with no new repository before the list is taken as it is: eight seconds. */
    private const val QUIET_POLLS = 16

    /** How long the add-then-read gap may last before the run gives up and retries next launch. */
    private const val REPOSITORY_FETCH_WAIT_MS = 30_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** One run at a time, for the whole process. */
    private val lock = Mutex()

    /**
     * True once a first run has finished its work in this process. The home screen builds itself
     * from whatever sources exist when it loads, and it loads before this finishes, so it has to
     * be told when to ask again.
     */
    private val _finished = MutableStateFlow(false)
    val finished: StateFlow<Boolean> = _finished.asStateFlow()

    @Volatile
    private var started = false

    /** Start the first run once per process. Safe to call from every activity creation. */
    fun start(application: Application) {
        if (started) return
        synchronized(this) {
            if (started) return
            started = true
        }
        try {
            scope.launch { run(application) }
        } catch (error: Throwable) {
            // Bootstrap is best-effort. A failure to even schedule it must never
            // take the process down or trigger the global restart handler.
            synchronized(this) { started = false }
            _finished.value = true
            Log.e(TAG, "first run could not be scheduled; continuing without it", error)
        }
    }

    /** The current activity, or null when none is alive. Never hold one across a suspension. */
    // On this line CommonActivity.activity is the plain weak reference, unsuppressed, so it is
    // exactly what the install path needs.
    private fun currentActivity() = runCatching { CommonActivity.activity }.getOrNull()

    private suspend fun run(application: Application) {
        try {
            lock.withLock {
                val prefs = application.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val repository = try {
                    seedRepository(application, prefs)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Throwable) {
                    Log.e(TAG, "repository seed failed; retrying on next launch", error)
                    null
                } ?: return@withLock

                // Isolate each phase: one broken repository/plugin path must not
                // prevent the remaining bootstrap work, and none of it may escape
                // into CloudStreamApp's uncaught-exception restart handler.
                runPhase("default plugins") { installDefaultPlugins(prefs, repository) }
                runPhase("starter providers") { installProviders(application, prefs) }
                // The last plugin to load can leave its own page on the screen; the app's chrome
                // has to be what the person sees when the install is over.
                runPhase("post-install cleanup") {
                  withContext(Dispatchers.Main) {
                    val activity = currentActivity()
                    MiraPluginPromoGuard.closeForeignDialogs(activity)
                    // A source can also put a dialog up that is not a fragment, and it stays on
                    // the window it was posted to. Rebuilding the activity this early takes the
                    // whole stack with it: the person is a few seconds into a first launch, so
                    // there is nothing of theirs to interrupt, and the fresh activity loads the
                    // sources that were just installed.
                    val early = System.currentTimeMillis() - processStartedAt < REBUILD_WINDOW_MS
                    if (early && activity is MainActivity && !activity.isFinishing) {
                        Log.i(TAG, "rebuilding the activity after the install")
                        activity.recreate()
                    }
                  }
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            // Last line of defence. SupervisorJob alone does not stop a launch
            // exception reaching Thread.UncaughtExceptionHandler, which in this
            // app saves last_error and restarts the process. Bootstrap failure
            // is recoverable on the next launch; a restart loop is not.
            Log.e(TAG, "first run failed; continuing without bootstrap", error)
        } finally {
            _finished.value = true
        }
    }

    private suspend fun runPhase(name: String, block: suspend () -> Unit) {
        try {
            block()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            Log.e(TAG, "$name phase failed; continuing bootstrap", error)
        }
    }

    /**
     * Add the Mega repository, once, atomically.
     *
     * The check and the add happen under the same lock as everything else, so two activities can
     * never both add it, and the flag is only set after the add actually succeeded.
     */
    private suspend fun seedRepository(
        application: Application,
        prefs: android.content.SharedPreferences,
    ): RepositoryData? {
        val repository = RepositoryData(name = "MegaRepo", url = MEGA_REPO_URL)
        if (prefs.getBoolean(REPO_SEEDED, false)) return repository
        val added = runCatching {
            if (RepositoryManager.getRepositories().none { it.url == MEGA_REPO_URL }) {
                RepositoryManager.addRepository(repository)
            }
            true
        }.getOrDefault(false)
        if (!added) {
            Log.i(TAG, "the repository could not be added this time")
            return null
        }
        prefs.edit().putBoolean(REPO_SEEDED, true).apply()
        return repository
    }

    /**
     * The extensions the Mega repository itself publishes: the small one that adds the rest of the
     * repositories. Each success is recorded by name, so a run where two of three fail leaves the
     * two to retry instead of counting the run as done.
     */
    private suspend fun installDefaultPlugins(
        prefs: android.content.SharedPreferences,
        repository: RepositoryData,
    ) {
        // The repository was added a moment ago, and its list only exists once the fetch behind
        // addRepository finishes. Reading it immediately returns null, and that null used to end
        // the whole first run silently: no bootstrap extension, so no repositories, so no
        // providers, and the home screen said there was no source.
        val plugins = awaitRepoPlugins(repository)
        if (plugins.isNullOrEmpty()) {
            Log.i(TAG, "the repository has not published its plugins yet")
            return
        }
        val done = prefs.getStringSet(DEFAULT_PLUGINS_DONE, emptySet()) ?: emptySet()
        val wanted = plugins.filter { wrapper ->
            val plugin = wrapper.plugin
            val language = plugin.language?.lowercase()?.trim()
            plugin.internalName !in done &&
                (language.isNullOrEmpty() || language in DEFAULT_LANGUAGES)
        }
        if (wanted.isEmpty()) return

        var installed = 0
        wanted.forEach { wrapper ->
            val plugin = wrapper.plugin
            val ok = download(plugin, repository.url)
            if (ok) {
                installed++
                // Recorded by name, so a run where two of three fail leaves exactly those two to
                // retry instead of marking the whole step done.
                prefs.edit()
                    .putStringSet(
                        DEFAULT_PLUGINS_DONE,
                        (prefs.getStringSet(DEFAULT_PLUGINS_DONE, emptySet()) ?: emptySet()) +
                            plugin.internalName
                    )
                    .apply()
            }
            Log.i(TAG, "default ${plugin.internalName}: $ok")
        }
        Log.i(TAG, "installed $installed of ${wanted.size} default plugins")
    }

    /**
     * The providers, installed in the background until the cap is full.
     *
     * The order is his: Arabic general and streaming first, then the English general ones, then
     * everything else by size so the budget buys the most extensions rather than one fat one. The
     * run stops cleanly at the cap. The total is read off the device, so a retried or half-written
     * download is never counted twice.
     */
    private suspend fun installProviders(
        application: Application,
        prefs: android.content.SharedPreferences,
    ) {
        val usedAlready = MiraPluginBudget.installedBytes(application)
        if (usedAlready >= MiraPluginBudget.MAX_BYTES) {
            Log.i(TAG, "the cap is already full: $usedAlready bytes installed")
            return
        }

        waitForRepositories(prefs)

        // The repository list is not the same on every device: the bootstrap extension adds its
        // repositories as its own fetches finish, and one run saw 32 of them while the next saw 8
        // and installed 36 providers of 745. So the fill is not one pass over one list. It keeps
        // looking for repositories that have appeared since, and stops when the cap is full, when
        // there is nothing new left, or when a whole round adds nothing.
        val installDeadline = System.currentTimeMillis() + INSTALL_BUDGET_MS
        var round = 0
        var idleRounds = 0
        while (System.currentTimeMillis() < installDeadline) {
            round++
            val repositories = RepositoryManager.getRepositories().toList()
            val done = prefs.getStringSet(PROVIDERS_DONE, emptySet()) ?: emptySet()
            val candidates = ArrayList<Pair<RepositoryData, SitePlugin>>()
            // One entry per plugin name. The file path is salted by repository URL, so the same
            // plugin offered by two repositories used to install twice and spend the cap twice.
            val seenNames = HashSet<String>()
            repositories.forEach { repository ->
                runCatching { RepositoryManager.getRepoPlugins(repository) }.getOrNull()
                    ?.forEach { wrapper ->
                        val plugin = wrapper.plugin
                        if (plugin.status == 0) return@forEach
                        if (plugin.internalName in done) return@forEach
                        if (MiraPluginBudget.isInstalled(application, plugin.internalName, repository.url)) {
                            return@forEach
                        }
                        if (!seenNames.add(plugin.internalName)) return@forEach
                        candidates.add(repository to plugin)
                    }
            }
            Log.i(TAG, "round $round: ${repositories.size} repositories, ${candidates.size} candidates")
            if (candidates.isEmpty()) {
                idleRounds++
                if (idleRounds >= 2) break
                delay(4_000)
                continue
            }
            val filled = installRound(application, prefs, candidates)
            if (filled >= MiraPluginBudget.MAX_BYTES) break
            // Another look costs a fetch per repository, so only take it when it can pay.
            if (round >= MAX_ROUNDS) break
            delay(3_000)
        }
    }

    /** One pass over the candidates in hand. Returns the bytes installed when it finished. */
    private suspend fun installRound(
        application: Application,
        prefs: android.content.SharedPreferences,
        candidates: List<Pair<RepositoryData, SitePlugin>>,
    ): Long {
        val ordered = candidates.sortedWith(
            compareBy({ rankOf(it.second) }, { it.second.fileSize ?: Long.MAX_VALUE })
        )

        var used = MiraPluginBudget.installedBytes(application)
        var installed = 0
        var skipped = 0
        MiraPluginBootstrap.publishProgress(installed, used)
        try {
            for ((repository, plugin) in ordered) {
                val size = plugin.fileSize ?: 0L
                if (size > MAX_PLUGIN_BYTES) {
                    skipped++
                    continue
                }
                if (size > 0 && used + size > MiraPluginBudget.MAX_BYTES) {
                    skipped++
                    continue
                }
                val ok = download(plugin, repository.url)
                if (ok) {
                    // The cap is on bytes actually written. A declared size is a claim, and a
                    // plugin with no declared size used to skip the check entirely, so the only
                    // honest test is the directory after the file landed.
                    val after = MiraPluginBudget.installedBytes(application)
                    // One fat plugin must not eat the whole cap: a plugin with no
                    // declared size once landed at ~20 MB and starved every other
                    // source, leaving Home with no provider. Cap each plugin.
                    if (after - used > MAX_PLUGIN_BYTES) {
                        val path = PluginManager.getPluginPath(application, plugin.internalName, repository.url)
                        runCatching {
                            PluginManager.unloadPlugin(path.absolutePath)
                            path.delete()
                        }
                        used = MiraPluginBudget.installedBytes(application)
                        skipped++
                        Log.i(TAG, "${plugin.internalName}: too large alone, taken out again ($used bytes)")
                        continue
                    }
                    if (after > MiraPluginBudget.MAX_BYTES) {
                        val path = PluginManager.getPluginPath(application, plugin.internalName, repository.url)
                        runCatching {
                            PluginManager.unloadPlugin(path.absolutePath)
                            path.delete()
                        }
                        used = MiraPluginBudget.installedBytes(application)
                        Log.i(TAG, "${plugin.internalName}: over the cap, taken out again ($used bytes)")
                        break
                    }
                    installed++
                    // A plugin shows its own page from load(), and the install loads one every few
                    // hundred milliseconds: closing them only at the end leaves the advert on the
                    // screen for the whole run, which is what the last walk photographed.
                    withContext(Dispatchers.Main) {
                        MiraPluginPromoGuard.closeForeignDialogs(currentActivity())
                    }
                    used = after
                    prefs.edit()
                        .putStringSet(
                            PROVIDERS_DONE,
                            (prefs.getStringSet(PROVIDERS_DONE, emptySet()) ?: emptySet()) +
                                plugin.internalName
                        )
                        .apply()
                }
                MiraPluginBootstrap.publishProgress(installed, used)
                Log.i(TAG, "${plugin.internalName}: $ok ($installed in, $used bytes)")
            }
        } finally {
            // A cancelled run must not leave the line on screen for the rest of the process.
            MiraPluginBootstrap.publishProgress(null)
        }
        Log.i(
            TAG,
            "installed $installed of ${ordered.size} providers, $used bytes of " +
                "${MiraPluginBudget.MAX_BYTES}, $skipped did not fit"
        )
        return used
    }

    /** The repository's plugin list, waiting for the fetch the add started. Capped, never endless. */
    private suspend fun awaitRepoPlugins(repository: RepositoryData): List<PluginWrapper>? {
        val deadline = System.currentTimeMillis() + REPOSITORY_FETCH_WAIT_MS
        while (true) {
            val plugins = runCatching { RepositoryManager.getRepoPlugins(repository) }.getOrNull()
            if (!plugins.isNullOrEmpty()) return plugins
            if (System.currentTimeMillis() >= deadline) return plugins
            delay(500)
        }
    }

    /** One download, against whichever activity is alive right now. */
    private suspend fun download(plugin: SitePlugin, repositoryUrl: String): Boolean {
        val activity = currentActivity()
        if (activity == null) {
            // Never a silent false: a run that installs nothing has to say why in the log.
            Log.i(TAG, "${plugin.internalName}: no activity for the install")
            return false
        }
        return runCatching {
            PluginManager.downloadPlugin(
                activity = activity,
                pluginUrl = plugin.url,
                pluginHash = plugin.fileHash,
                internalName = plugin.internalName,
                repositoryUrl = repositoryUrl,
                loadPlugin = true,
            )
        }.getOrDefault(false)
    }

    private fun rankOf(plugin: SitePlugin): Int {
        val language = plugin.language?.lowercase()?.trim()
        return when {
            plugin.internalName in MiraPluginBootstrap.PREFERRED_ARABIC -> 0
            language == "ar" || language == "arz" -> 1
            plugin.internalName in MiraPluginBootstrap.PREFERRED_ENGLISH -> 2
            language == "en" -> 3
            else -> 4
        }
    }

    /**
     * The repositories appear only after the Mega extension has loaded and fetched its list.
     *
     * Waiting is capped, and a device that has already been seen with more than one repository does
     * not wait the full time again: the wait is for the first time the list is built, not for every
     * launch of an install that has not finished yet.
     */
    private suspend fun waitForRepositories(
        prefs: android.content.SharedPreferences,
    ): List<RepositoryData> {
        val seenBefore = prefs.getBoolean(REPOSITORIES_SEEN, false)
        val budget = if (seenBefore) 25_000L else 40_000L
        val deadline = System.currentTimeMillis() + budget
        // The bootstrap extension adds its repositories one at a time, so "more than one" is not
        // the end of the list: the run that shipped 31 providers of 745 stopped here, with two
        // repositories in hand and thirty-eight still on their way. Wait for the count to stop
        // growing instead, and only then take the list.
        var last = -1
        var stable = 0
        while (System.currentTimeMillis() < deadline) {
            val count = RepositoryManager.getRepositories().size
            // A full list is the answer: no waiting at all on a device that already has them.
            if (count >= ENOUGH_REPOSITORIES) break
            // Otherwise the bootstrap extension is still adding them in batches, and a short
            // quiet spell is not the end: the run that waited 1.5 s took 8 of 40 repositories.
            if (count > 1 && count == last) {
                stable++
                if (stable >= QUIET_POLLS) break
            } else {
                stable = 0
            }
            last = count
            delay(500)
        }
        val repositories = RepositoryManager.getRepositories().toList()
        if (repositories.size > 1) prefs.edit().putBoolean(REPOSITORIES_SEEN, true).apply()
        Log.i(TAG, "repositories in hand: ${repositories.size}")
        return repositories
    }

    private val DEFAULT_LANGUAGES = setOf("ar", "arz", "en")
}
