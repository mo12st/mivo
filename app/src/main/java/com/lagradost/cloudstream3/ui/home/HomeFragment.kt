/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.home

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.DialogInterface
import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.ArrayAdapter
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.appcompat.app.AlertDialog
import androidx.core.net.toUri
import androidx.core.view.doOnLayout
import androidx.core.view.isGone
import androidx.core.view.isInvisible
import androidx.compose.runtime.mutableStateOf
import androidx.core.view.isVisible
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.lifecycleScope
import androidx.preference.PreferenceManager
import androidx.recyclerview.widget.RecyclerView
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getActivity
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.chip.Chip
import com.lagradost.api.Log
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.APIHolder.apis
import com.lagradost.cloudstream3.APIHolder.getApiFromNameNull
import com.lagradost.cloudstream3.APIHolder.unixTimeMS
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.ui.mira.MiraContentFilter
import com.lagradost.cloudstream3.ui.mira.MiraHomeActions
import com.lagradost.cloudstream3.ui.mira.MiraHomeItem
import com.lagradost.cloudstream3.ui.mira.MiraHomeRail
import com.lagradost.cloudstream3.ui.mira.MiraHomeScreen
import com.lagradost.cloudstream3.ui.mira.MiraHomeState
import com.lagradost.cloudstream3.ui.WatchType
import com.lagradost.cloudstream3.ui.result.START_ACTION_LOAD_EP
import com.lagradost.cloudstream3.ui.result.START_ACTION_RESUME_LATEST
import com.lagradost.cloudstream3.ui.result.getId
import com.lagradost.cloudstream3.utils.AppContextUtils.loadSearchResult
import com.lagradost.cloudstream3.AllLanguagesName
import com.lagradost.cloudstream3.CommonActivity.showToast
import com.lagradost.cloudstream3.MainAPI
import com.mira.app.R
import com.lagradost.cloudstream3.MovieSearchResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.mira.app.databinding.FragmentHomeBinding
import com.mira.app.databinding.HomeEpisodesExpandedBinding
import com.mira.app.databinding.HomeSelectMainpageBinding
import com.mira.app.databinding.TvtypesChipsBinding
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.mvvm.observe
import com.lagradost.cloudstream3.mvvm.observeNullable
import com.lagradost.cloudstream3.plugins.MiraFirstRun
import com.lagradost.cloudstream3.plugins.Plugin
import com.lagradost.cloudstream3.ui.APIRepository.Companion.noneApi
import com.lagradost.cloudstream3.ui.APIRepository.Companion.randomApi
import com.lagradost.cloudstream3.ui.BaseFragment
import com.lagradost.cloudstream3.ui.account.AccountHelper.showAccountSelectLinear
import com.lagradost.cloudstream3.ui.account.AccountViewModel
import com.lagradost.cloudstream3.ui.search.SEARCH_ACTION_LOAD
import com.lagradost.cloudstream3.ui.search.SEARCH_ACTION_PLAY_FILE
import com.lagradost.cloudstream3.ui.search.SearchAdapter
import com.lagradost.cloudstream3.ui.search.SearchClickCallback
import com.lagradost.cloudstream3.ui.search.SearchHelper.handleSearchClickCallback
import com.lagradost.cloudstream3.ui.setRecycledViewPool
import com.lagradost.cloudstream3.ui.settings.Globals.EMULATOR
import com.lagradost.cloudstream3.ui.settings.Globals.PHONE
import com.lagradost.cloudstream3.ui.settings.Globals.TV
import com.lagradost.cloudstream3.ui.settings.Globals.isLandscape
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.utils.AppContextUtils.filterProviderByPreferredMedia
import com.lagradost.cloudstream3.utils.AppContextUtils.getApiProviderLangSettings
import com.lagradost.cloudstream3.utils.AppContextUtils.isNetworkAvailable
import com.lagradost.cloudstream3.utils.AppContextUtils.isRecyclerScrollable
import com.lagradost.cloudstream3.utils.AppContextUtils.loadSearchResult
import com.lagradost.cloudstream3.utils.AppContextUtils.openBrowser
import com.lagradost.cloudstream3.utils.AppContextUtils.ownHide
import com.lagradost.cloudstream3.utils.AppContextUtils.ownShow
import com.lagradost.cloudstream3.utils.AppContextUtils.setDefaultFocus
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.attachBackPressedCallback
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.detachBackPressedCallback
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.EmptyEvent
import com.lagradost.cloudstream3.utils.SubtitleHelper.getFlagFromIso
import com.lagradost.cloudstream3.utils.TvChannelUtils
import com.lagradost.cloudstream3.utils.UIHelper.dismissSafe
import com.lagradost.cloudstream3.utils.UIHelper.fixSystemBarsPadding
import com.lagradost.cloudstream3.utils.UIHelper.getSpanCount
import com.lagradost.cloudstream3.utils.UIHelper.navigate
import com.lagradost.cloudstream3.utils.UIHelper.popupMenuNoIconsAndNoStringRes
import com.lagradost.cloudstream3.utils.UIHelper.toPx

private const val TAG = "HomeFragment"

class HomeFragment : BaseFragment<FragmentHomeBinding>(
    BindingCreator.Bind(FragmentHomeBinding::bind)
) {
    companion object {
        // Used for configuration changed events to fix any popups that are not attached to a fragment
        val configEvent = EmptyEvent()
        var currentSpan = 1

        private val errorProfilePics = listOf(
            R.drawable.monke_benene,
            R.drawable.monke_burrito,
            R.drawable.monke_coco,
            R.drawable.monke_cookie,
            R.drawable.monke_flusdered,
            R.drawable.monke_funny,
            R.drawable.monke_like,
            R.drawable.monke_party,
            R.drawable.monke_sob,
            R.drawable.monke_drink,
        )

        val errorProfilePic = errorProfilePics.random()

        fun Context.getDisplayName(apiName: String?): String? {
            return when (apiName) {
                noneApi.name -> getString(R.string.none)
                randomApi.name -> getString(R.string.home_random)
                else -> apiName
            }
        }

        //fun Activity.loadHomepageList(
        //    item: HomePageList,
        //    deleteCallback: (() -> Unit)? = null,
        //) {
        //    loadHomepageList(
        //        expand = HomeViewModel.ExpandableHomepageList(item, 1, false),
        //        deleteCallback = deleteCallback,
        //        expandCallback = null
        //    )
        //}

        // returns a BottomSheetDialog that will be hidden with OwnHidden upon hide, and must be saved to be able call ownShow in onCreateView

        fun Activity.loadHomepageList(
            expand: HomeViewModel.ExpandableHomepageList,
            deleteCallback: (() -> Unit)? = null,
            expandCallback: (suspend (String) -> HomeViewModel.ExpandableHomepageList?)? = null,
            dismissCallback: (() -> Unit),
        ): BottomSheetDialog {
            val context = this
            val bottomSheetDialogBuilder = BottomSheetDialog(context)
            val binding: HomeEpisodesExpandedBinding = HomeEpisodesExpandedBinding.inflate(
                bottomSheetDialogBuilder.layoutInflater,
                null,
                false
            )
            bottomSheetDialogBuilder.setContentView(binding.root)
            //val title = bottomSheetDialogBuilder.findViewById<TextView>(R.id.home_expanded_text)!!

            //title.findViewTreeLifecycleOwner().lifecycle.addObserver()

            val item = expand.list
            binding.homeExpandedText.text = item.name
            // val recycle =
            //    bottomSheetDialogBuilder.findViewById<AutofitRecyclerView>(R.id.home_expanded_recycler)!!
            //val titleHolder =
            //    bottomSheetDialogBuilder.findViewById<FrameLayout>(R.id.home_expanded_drag_down)!!

            // main {
            //(bottomSheetDialogBuilder.ownerActivity as androidx.fragment.app.FragmentActivity?)?.supportFragmentManager?.fragments?.lastOrNull()?.viewLifecycleOwner?.apply {
            //    println("GOT LIFE: lifecycle $this")
            //    this.lifecycle.addObserver(object : DefaultLifecycleObserver {
            //        override fun onResume(owner: LifecycleOwner) {
            //            super.onResume(owner)
            //            println("onResume!!!!")
            //            bottomSheetDialogBuilder?.ownShow()
            //        }

            //        override fun onStop(owner: LifecycleOwner) {
            //            super.onStop(owner)
            //            bottomSheetDialogBuilder?.ownHide()
            //        }
            //    })
            //}
            // }
            //val delete = bottomSheetDialogBuilder.home_expanded_delete
            binding.homeExpandedDelete.isGone = deleteCallback == null
            if (deleteCallback != null) {
                binding.homeExpandedDelete.setOnClickListener {
                    try {
                        val builder: AlertDialog.Builder = AlertDialog.Builder(context)
                        val dialogClickListener =
                            DialogInterface.OnClickListener { _, which ->
                                when (which) {
                                    DialogInterface.BUTTON_POSITIVE -> {
                                        deleteCallback.invoke()
                                        bottomSheetDialogBuilder.dismissSafe(this)
                                    }

                                    DialogInterface.BUTTON_NEGATIVE -> {}
                                }
                            }

                        builder.setTitle(R.string.clear_history)
                            .setMessage(
                                context.getString(R.string.delete_message).format(
                                    item.name
                                )
                            )
                            .setPositiveButton(R.string.delete, dialogClickListener)
                            .setNegativeButton(R.string.cancel, dialogClickListener)
                            .show().setDefaultFocus()
                    } catch (e: Exception) {
                        logError(e)
                        // ye you somehow fucked up formatting did you?
                    }
                }
            }
            binding.homeExpandedDragDown.setOnClickListener {
                bottomSheetDialogBuilder.dismissSafe(this)
            }


            // Span settings
            binding.homeExpandedRecycler.spanCount = context.getSpanCount(item.isHorizontalImages)
            binding.homeExpandedRecycler.setRecycledViewPool(SearchAdapter.sharedPool)
            binding.homeExpandedRecycler.adapter =
                SearchAdapter(binding.homeExpandedRecycler,item.isHorizontalImages) { callback ->
                    handleSearchClickCallback(callback)
                    if (callback.action == SEARCH_ACTION_LOAD || callback.action == SEARCH_ACTION_PLAY_FILE) {
                        bottomSheetDialogBuilder.ownHide() // we hide here because we want to resume it later
                        //bottomSheetDialogBuilder.dismissSafe(this)
                    }
                }.apply {
                    submitList(item.list)
                    hasNext = expand.hasNext
                }

            binding.homeExpandedRecycler.addOnScrollListener(object :
                RecyclerView.OnScrollListener() {
                var expandCount = 0
                val name = expand.list.name

                override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                    super.onScrollStateChanged(recyclerView, newState)

                    val adapter = recyclerView.adapter
                    if (adapter !is SearchAdapter) return

                    val count = adapter.itemCount
                    val currentHasNext = adapter.hasNext
                    //!recyclerView.canScrollVertically(1)
                    if (!recyclerView.isRecyclerScrollable() && currentHasNext && expandCount != count) {
                        expandCount = count
                        ioSafe {
                            expandCallback?.invoke(name)?.let { newExpand ->
                                (recyclerView.adapter as? SearchAdapter?)?.apply {
                                    hasNext = newExpand.hasNext
                                    submitList(newExpand.list.list)
                                }
                            }
                        }
                    }
                }
            })

            val spanListener = Runnable {
                binding.homeExpandedRecycler.spanCount = context.getSpanCount(item.isHorizontalImages)
                // We want to rebind everything to update the UI, however we also want to avoid
                // any animations ect, this is the easiest way to do this, and the most correct
                @SuppressLint("NotifyDataSetChanged")
                binding.homeExpandedRecycler.adapter?.notifyDataSetChanged()
            }

            configEvent += spanListener

            bottomSheetDialogBuilder.setOnDismissListener {
                dismissCallback.invoke()
                configEvent -= spanListener
            }

            //(recycle.adapter as SearchAdapter).notifyDataSetChanged()

            bottomSheetDialogBuilder.show()
            return bottomSheetDialogBuilder
        }

        private fun getPairList(
            anime: Chip?,
            cartoons: Chip?,
            tvs: Chip?,
            docs: Chip?,
            movies: Chip?,
            asian: Chip?,
            livestream: Chip?,
            torrent: Chip?,
            nsfw: Chip?,
            others: Chip?,
        ): List<Pair<Chip?, List<TvType>>> {
            // This list should be same order as home screen to aid navigation
            return listOf(
                Pair(movies, listOf(TvType.Movie)),
                Pair(tvs, listOf(TvType.TvSeries)),
                Pair(anime, listOf(TvType.Anime, TvType.OVA, TvType.AnimeMovie)),
                Pair(asian, listOf(TvType.AsianDrama)),
                Pair(cartoons, listOf(TvType.Cartoon)),
                Pair(docs, listOf(TvType.Documentary)),
                Pair(livestream, listOf(TvType.Live)),
                Pair(torrent, listOf(TvType.Torrent)),
                Pair(nsfw, listOf(TvType.NSFW)),
                Pair(others, listOf(TvType.Others)),
            )
        }

        private fun getPairList(header: TvtypesChipsBinding) = getPairList(
            header.homeSelectAnime,
            header.homeSelectCartoons,
            header.homeSelectTvSeries,
            header.homeSelectDocumentaries,
            header.homeSelectMovies,
            header.homeSelectAsian,
            header.homeSelectLivestreams,
            header.homeSelectTorrents,
            header.homeSelectNsfw,
            header.homeSelectOthers
        )

        fun validateChips(header: TvtypesChipsBinding?, validTypes: List<TvType>) {
            if (header == null) return
            val pairList = getPairList(header)
            for ((button, types) in pairList) {
                val isValid = validTypes.any { types.contains(it) }
                button?.isVisible = isValid
            }
        }

        fun updateChips(header: TvtypesChipsBinding?, selectedTypes: List<TvType>) {
            if (header == null) return
            val pairList = getPairList(header)
            for ((button, types) in pairList) {
                button?.isChecked =
                    button.isVisible && selectedTypes.any { types.contains(it) }
            }
        }

        fun bindChips(
            header: TvtypesChipsBinding?,
            selectedTypes: List<TvType>,
            validTypes: List<TvType>,
            callback: (List<TvType>) -> Unit
        ) {
            bindChips(header, selectedTypes, validTypes, callback, null, null)
        }

        fun bindChips(
            header: TvtypesChipsBinding?,
            selectedTypes: List<TvType>,
            validTypes: List<TvType>,
            callback: (List<TvType>) -> Unit,
            nextFocusDown: Int?,
            nextFocusUp: Int?
        ) {
            if (header == null) return
            val pairList = getPairList(header)
            for ((button, types) in pairList) {
                val isValid = validTypes.any { types.contains(it) }
                button?.isVisible = isValid
                button?.isChecked = isValid && selectedTypes.any { types.contains(it) }
                button?.isFocusable = true
                if (isLayout(TV)) {
                    button?.isFocusableInTouchMode = true
                }

                if (nextFocusDown != null)
                    button?.nextFocusDownId = nextFocusDown

                if (nextFocusUp != null)
                    button?.nextFocusUpId = nextFocusUp

                button?.setOnCheckedChangeListener { _, _ ->
                    val list = ArrayList<TvType>()
                    for ((sbutton, vvalidTypes) in pairList) {
                        if (sbutton?.isChecked == true)
                            list.addAll(vvalidTypes)
                    }
                    callback(list)
                }
            }
        }

        fun Context.selectHomepage(selectedApiName: String?, callback: (String) -> Unit) {
            val validAPIs = filterProviderByPreferredMedia().toMutableList()

            validAPIs.add(0, randomApi)
            validAPIs.add(0, noneApi)
            //val builder: AlertDialog.Builder = AlertDialog.Builder(this)
            //builder.setView(R.layout.home_select_mainpage)
            val builder =
                BottomSheetDialog(this)

            builder.behavior.state = BottomSheetBehavior.STATE_EXPANDED
            val binding: HomeSelectMainpageBinding = HomeSelectMainpageBinding.inflate(
                builder.layoutInflater,
                null,
                false
            )

            builder.setContentView(binding.root)
            builder.show()
            builder.let { dialog ->
                val isMultiLang = getApiProviderLangSettings().let { set ->
                    set.size > 1 || set.contains(AllLanguagesName)
                }
                //dialog.window?.setGravity(Gravity.BOTTOM)

                var currentApiName = selectedApiName

                var currentValidApis: MutableList<MainAPI> = mutableListOf()
                val preSelectedTypes = DataStoreHelper.homePreference.toMutableList()

                binding.cancelBtt.setOnClickListener {
                    dialog.dismissSafe()
                }

                binding.applyBtt.setOnClickListener {
                    if (currentApiName != selectedApiName) {
                        currentApiName?.let(callback)
                    }
                    dialog.dismissSafe()
                }

                var pinnedphashset = DataStoreHelper.pinnedProviders.toHashSet()

                val listView = dialog.findViewById<ListView>(R.id.listview1)

                val arrayAdapter = object : ArrayAdapter<String>(
                    this, R.layout.sort_bottom_single_provider_choice,
                    mutableListOf()
                ) {
                    override fun getView(
                        position: Int,
                        convertView: View?,
                        parent: ViewGroup
                    ): View {
                        val view = convertView ?: LayoutInflater.from(context)
                            .inflate(R.layout.sort_bottom_single_provider_choice, parent, false)
                        val titleText = view.findViewById<TextView>(R.id.text1)
                        val pinIcon = view.findViewById<ImageView>(R.id.pinicon)
                        val settingsIcon = view.findViewById<ImageView>(R.id.action_settings)

                        val name = getItem(position)
                        titleText?.text = name
                        val providerApi = currentValidApis[position]
                        val isPinned =
                            pinnedphashset.contains(providerApi.name)
                        pinIcon.visibility = if (isPinned) View.VISIBLE else View.GONE

                        val pluginInstance = providerApi.sourcePlugin?.let { PluginManager.plugins[it] } as? Plugin
                        val isDownloadedPluginWithSettings = pluginInstance?.openSettings != null && !isLayout(TV)

                        settingsIcon.visibility = if (isDownloadedPluginWithSettings) View.VISIBLE else View.GONE
                        if (isDownloadedPluginWithSettings) {
                            settingsIcon.setOnClickListener {
                                try {
                                    val activityContext = it.context.getActivity() ?: it.context
                                    pluginInstance.openSettings?.invoke(activityContext)
                                } catch (e: Throwable) {
                                    logError(e)
                                }
                            }
                        }

                        return view
                    }
                }
                listView?.adapter = arrayAdapter
                listView?.choiceMode = AbsListView.CHOICE_MODE_SINGLE

                listView?.setOnItemClickListener { _, _, i, _ ->
                    if (currentValidApis.isNotEmpty()) {
                        currentApiName = currentValidApis[i].name
                        //to switch to apply simply remove this
                        currentApiName.let(callback)
                        dialog.dismissSafe()
                    }
                }

                fun updateList() {
                    DataStoreHelper.homePreference = preSelectedTypes
                    val pinnedp = DataStoreHelper.pinnedProviders.toList()
                    pinnedphashset = pinnedp.toHashSet()
                    arrayAdapter.clear()
                    val sortedApis = validAPIs
                        .filter {
                            val isPinned = pinnedphashset.contains(it.name)

                            // Hide pinned NSFW when NSFW not selected. NSFW is distracting when not chosen.
                            if (isPinned && !preSelectedTypes.contains(TvType.NSFW)) {
                                if (it.supportedTypes.all { type -> type == TvType.NSFW }) return@filter false
                            }

                            it.hasMainPage && (isPinned || it.supportedTypes.any(
                                preSelectedTypes::contains
                            ))
                        }
                        .sortedBy { it.name.lowercase() }

                    val sortedApiMap = LinkedHashMap<String, MainAPI>().apply {
                        sortedApis.forEach { put(it.name, it) }
                    }

                    val pinnedApis = pinnedp.asReversed().mapNotNull { name ->
                        sortedApiMap[name]
                    }

                    val remainingApis = sortedApis.filterNot { pinnedphashset.contains(it.name) }

                    currentValidApis = mutableListOf<MainAPI>().apply {
                        addAll(validAPIs.take(2))
                        addAll(pinnedApis)
                        addAll(remainingApis)
                    }

                    val names = currentValidApis.map {
                        val displayName = getDisplayName(it.name)
                        if (isMultiLang) "${getFlagFromIso(it.lang)?.plus(" ") ?: ""}$displayName" else displayName
                    }
                    val index = currentValidApis.map { it.name }.indexOf(currentApiName)
                    listView?.setItemChecked(index, true)
                    arrayAdapter.addAll(names)
                    arrayAdapter.notifyDataSetChanged()
                }
                // pin provider on hold
                listView?.setOnItemLongClickListener { _, _, i, _ ->
                    if (currentValidApis.isNotEmpty() && i > 1) {
                        val pinnedp = DataStoreHelper.pinnedProviders.toMutableList()
                        val thisapi = currentValidApis[i].name
                        if (pinnedp.contains(thisapi)) {
                            pinnedp.remove(thisapi)
                        } else {
                            pinnedp.add(thisapi)
                        }
                        DataStoreHelper.pinnedProviders = pinnedp.toTypedArray()
                        updateList()
                    }
                    true
                }

                bindChips(
                    binding.tvtypesChipsScroll.tvtypesChips,
                    preSelectedTypes,
                    validAPIs.flatMap { it.supportedTypes }.distinct()
                ) { list ->
                    preSelectedTypes.clear()
                    preSelectedTypes.addAll(list)
                    updateList()
                }
                updateList()
            }
        }
    }

    private val homeViewModel: HomeViewModel by activityViewModels()
    private val homeComposeState = HomeComposeState()
    private val accountViewModel: AccountViewModel by activityViewModels()

    fun addMovies(cards: List<SearchResponse>) {
        val ctx = context ?: run {
            Log.e(TAG, "Context is null, aborting addMovies")
            return
        }

        try {
            val existingId = TvChannelUtils.getChannelId(ctx, getString(R.string.app_name))
            if (existingId != null) {
                Log.d(TAG, "Channel ID: $existingId")

                val programCards = cards

                TvChannelUtils.addPrograms(
                    context = ctx,
                    channelId = existingId,
                    items = programCards
                )
            } else {
                Log.d(TAG, "Channel does not exist")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error adding movies: $e")
        }
    }

    private fun deleteAll() {
        val ctx = context ?: run {
            Log.e(TAG, "Context is null, aborting deleteAll")
            return
        }

        try {
            val existingId = TvChannelUtils.getChannelId(ctx, getString(R.string.app_name))
            if (existingId != null) {
                Log.d(TAG, "Channel ID: $existingId")
                TvChannelUtils.deleteStoredPrograms(ctx)
            } else {
                Log.d(TAG, "Channel does not exist")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error deleting programs: ${e.message}")
        }
    }

    override fun pickLayout(): Int? =
        if (isLayout(PHONE)) R.layout.fragment_home else R.layout.fragment_home_tv

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View? {
        bottomSheetDialog?.ownShow()
        return super.onCreateView(inflater, container, savedInstanceState)
    }

    /** Where title ratings come from. The default source knows nothing, so nothing is hidden by ratings yet. */
    private val ratingSource: RatingSource = UnknownRatingSource

    /** Reads the Settings switch that hides weak titles. On by default. */
    private fun hideWeakTitles(): Boolean {
        val context = context ?: return true
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getBoolean(getString(R.string.hide_weak_titles_key), true)
    }

    /** The content filter's own answer, so search, home and the library all ask it the same way. */
    private fun isHiddenItem(item: SearchResponse): Boolean {
        val context = context ?: return false
        return MiraContentFilter.isHidden(context, item.name, item.type)
    }

    /** Reads the Settings choice for the home layout. Spotlight is the default. */
    private fun refreshHomeLayout() {
        val context = context ?: return
        val id = PreferenceManager.getDefaultSharedPreferences(context)
            .getInt(getString(R.string.home_layout_key), 0)
        homeComposeState.layout = HomeLayout.fromId(id)
    }

    override fun onResume() {
        super.onResume()
        // The layout can change in Settings while this screen is paused.
        if (binding?.homeCompose?.isVisible == true) refreshHomeLayout()
    }

    /**
     * "No source chosen" and "a source with nothing" both arrive as no rows.
     * The screen has to say different things for each, so it is told which one this is.
     */
    private fun screenStateFor(noRows: Boolean): HomeScreenState = when {
        homeViewModel.apiName.value == noneApi.name -> HomeScreenState.NO_SOURCE
        noRows -> HomeScreenState.EMPTY_SOURCE
        else -> HomeScreenState.READY
    }

    /** Home as the concept's page reads it. Rebuilt whenever the sections change. */
    private val miraLookup = mutableMapOf<String, SearchResponse>()
    private val miraState = mutableStateOf(MiraHomeState(loading = true))
    private var miraSections: List<HomeSection> = emptyList()
    private var miraScreenState: HomeScreenState = HomeScreenState.LOADING
    private var miraBookmarksCache: List<DataStoreHelper.BookmarkedData> = emptyList()
    private var miraBookmarksCacheAtMs: Long = 0L

    /** Bookmarks are read from disk-backed prefs; refresh at most every 30s. */
    private fun miraBookmarks(): List<DataStoreHelper.BookmarkedData> {
        val now = System.currentTimeMillis()
        if (now - miraBookmarksCacheAtMs > 30_000L) {
            miraBookmarksCacheAtMs = now
            miraBookmarksCache = try {
                DataStoreHelper.getAllBookmarkedData()
            } catch (e: Throwable) {
                logError(e)
                emptyList()
            }
        }
        return miraBookmarksCache
    }

    private fun publishMiraHome(sections: List<HomeSection>, screenState: HomeScreenState) {
        miraSections = sections
        miraScreenState = screenState
        miraLookup.clear()
        fun keyOf(src: SearchResponse) = src.url + "|" + src.apiName
        fun itemOf(src: SearchResponse): MiraHomeItem {
            val key = keyOf(src)
            miraLookup[key] = src
            return MiraHomeItem(
                id = key,
                title = src.name,
                poster = src.posterUrl,
                backdrop = src.posterUrl,
                meta = (src as? MovieSearchResponse)?.year?.toString(),
            )
        }

        val resume = homeComposeState.resume.mapNotNull { source ->
            val r = source as? DataStoreHelper.ResumeWatchingResult ?: return@mapNotNull null
            val key = keyOf(r)
            miraLookup[key] = r
            val left = r.watchPos?.let { p ->
                val minutes = (p.duration - p.position).coerceAtLeast(0L) / 60000L
                if (minutes > 0) getString(R.string.mira_min_left, minutes) else null
            }
            MiraHomeItem(
                id = key,
                title = r.name,
                poster = r.posterUrl,
                backdrop = r.posterUrl,
                meta = r.episode?.let { ep -> getString(R.string.mira_episode_short, ep) },
                progress = r.watchPos?.let { p ->
                    if (p.duration > 0L) p.position.toFloat() / p.duration else null
                },
                remaining = left,
            )
        }

        // ── Personalization from real data only ──────────────────────────
        // SearchResponse carries no genres, so there is no honest
        // "Because you watched X" genre match against provider rows.
        // What is real: the user's own list (bookmarks), and Top Picks
        // re-ranking provider titles by the media types the user actually
        // watches/saves (resume + bookmarks). No invented similarity.
        val bookmarks = miraBookmarks()
            .filter { !isHiddenItem(it) }
            .sortedByDescending { it.bookmarkedTime }
        val personalRails = mutableListOf<MiraHomeRail>()
        if (bookmarks.size >= 2) {
            personalRails += MiraHomeRail(
                title = getString(R.string.mira_home_from_your_list),
                items = bookmarks.take(20).map(::itemOf),
                showSeeAll = false,
            )
        }
        val typeAffinity = mutableMapOf<TvType, Int>()
        homeComposeState.resume.forEach { item ->
            item.type?.let { typeAffinity[it] = (typeAffinity[it] ?: 0) + 2 }
        }
        bookmarks.forEach { item ->
            item.type?.let { typeAffinity[it] = (typeAffinity[it] ?: 0) + 1 }
        }
        if (typeAffinity.isNotEmpty()) {
            val alreadyShown = mutableSetOf<String>()
            sections.firstOrNull()?.items?.firstOrNull()?.let { alreadyShown += keyOf(it) }
            resume.forEach { alreadyShown += it.id }
            bookmarks.forEach { alreadyShown += keyOf(it) }
            sections.firstOrNull()?.items?.drop(1)?.forEach { alreadyShown += keyOf(it) }
            sections.getOrNull(1)?.items?.take(5)?.forEach { alreadyShown += keyOf(it) }
            val picks = sections
                .flatMap { it.items }
                .distinctBy(::keyOf)
                .filter { keyOf(it) !in alreadyShown && !isHiddenItem(it) }
                .mapIndexed { index, item ->
                    Triple(item, typeAffinity[item.type] ?: 0, index)
                }
                .filter { it.second > 0 }
                .sortedWith(
                    compareByDescending<Triple<SearchResponse, Int, Int>> { it.second }
                        .thenBy { it.third }
                )
                .take(12)
                .map { it.first }
            if (picks.size >= 4) {
                personalRails += MiraHomeRail(
                    title = getString(R.string.mira_home_top_picks),
                    items = picks.map(::itemOf),
                    showSeeAll = false,
                )
            }
        }

        val noSource = screenState == HomeScreenState.NO_SOURCE
        miraState.value = MiraHomeState(
            hero = sections.firstOrNull()?.items?.firstOrNull()?.let(::itemOf),
            heroLabel = null,
            myListLabel = getString(R.string.home_layout_my_list),
            infoLabel = getString(R.string.home_layout_info),
            continueWatching = resume,
            personalRails = personalRails,
            chips = sections.drop(1).take(4).map { it.name },
            discovery = sections.firstOrNull()?.items.orEmpty().drop(1).map(::itemOf),
            trending = sections.getOrNull(1)?.items.orEmpty().take(5).map(::itemOf),
            rails = sections.drop(2).map { section ->
                MiraHomeRail(section.name, section.items.map(::itemOf))
            },
            loading = screenState == HomeScreenState.LOADING,
            error = if (screenState == HomeScreenState.ERROR) getString(R.string.home_error_title) else null,
            emptyTitle = when (screenState) {
                HomeScreenState.NO_SOURCE -> getString(R.string.home_empty_no_source_title)
                HomeScreenState.EMPTY_SOURCE -> getString(R.string.home_empty_source_title, homeComposeState.sourceName.orEmpty())
                else -> null
            },
            emptyBody = when (screenState) {
                HomeScreenState.NO_SOURCE -> getString(R.string.home_empty_no_source_body)
                HomeScreenState.EMPTY_SOURCE -> getString(R.string.home_empty_source_body)
                else -> null
            },
            playLabel = getString(R.string.mira_play),
            myListLabel = getString(R.string.home_layout_my_list),
            infoLabel = getString(R.string.home_layout_info),
            continueLabel = getString(R.string.continue_watching),
            seeAllLabel = getString(R.string.home_layout_see_all),
            discoverLabel = getString(R.string.title_discover),
            trendingLabel = getString(R.string.mira_trending),
            retryLabel = getString(R.string.home_error_retry),
            emptyActionLabel = if (noSource) getString(R.string.home_empty_add_source) else getString(R.string.home_empty_try_source),
        )
    }

    private fun homeComposeActions() = HomeComposeActions(
        onOpen = { item ->
            binding?.homeCompose?.let { view ->
                val action = if (item is DataStoreHelper.ResumeWatchingResult) {
                    SEARCH_ACTION_PLAY_FILE
                } else {
                    SEARCH_ACTION_LOAD
                }
                homeViewModel.click(SearchClickCallback(action, view, -1, item))
            }
        },
        onSeeAll = { section -> homeViewModel.popup(section.source) },
        onPlay = { item ->
            // Play means: open the title and start what he has not finished yet.
            if (item is DataStoreHelper.ResumeWatchingResult) {
                val id = item.id
                if (id != null) {
                    activity?.loadSearchResult(item, START_ACTION_LOAD_EP, id)
                } else {
                    activity?.loadSearchResult(item)
                }
            } else {
                activity?.loadSearchResult(item, START_ACTION_RESUME_LATEST, null)
            }
        },
        onAddToList = { item ->
            val api = getApiFromNameNull(item.apiName)
            if (api != null) {
                lifecycleScope.launch {
                    // The title has to be loaded before it can be written: the library stores the
                    // loaded title's id, not the card's url.
                    val loaded = try {
                        api.load(item.url)
                    } catch (e: Throwable) {
                        logError(e)
                        null
                    }
                    if (loaded == null) {
                        showToast(R.string.home_layout_list_failed, Toast.LENGTH_SHORT)
                    } else {
                        val id = loaded.getId()
                        val wasInList = DataStoreHelper.getResultWatchState(id) != WatchType.NONE
                        if (wasInList) {
                            DataStoreHelper.setResultWatchState(id, WatchType.NONE.internalId)
                        } else {
                            DataStoreHelper.setResultWatchState(
                                id,
                                WatchType.PLANTOWATCH.internalId
                            )
                            DataStoreHelper.setBookmarkedData(
                                id,
                                DataStoreHelper.BookmarkedData(
                                    bookmarkedTime = unixTimeMS,
                                    id = id,
                                    latestUpdatedTime = unixTimeMS,
                                    name = loaded.name,
                                    url = loaded.url,
                                    apiName = loaded.apiName,
                                    type = loaded.type,
                                    posterUrl = loaded.posterUrl,
                                    year = loaded.year,
                                    syncData = loaded.syncData,
                                    plot = loaded.plot,
                                    tags = loaded.tags,
                                    score = loaded.score,
                                )
                            )
                        }
                        MainActivity.bookmarksUpdatedEvent(true)
                        MainActivity.reloadLibraryEvent(true)
                        showToast(
                            if (wasInList) R.string.home_layout_list_removed else R.string.home_layout_list_added,
                            Toast.LENGTH_SHORT
                        )
                    }
                }
            } else {
                showToast(R.string.home_layout_list_failed, Toast.LENGTH_SHORT)
            }
        },
        onSearch = { query -> homeViewModel.queryTextSubmit(query) },
        onShowMore = { section -> homeViewModel.expand(section.name) },
        onSwitchSource = {
            binding?.homeCompose?.let { view ->
                view.context.selectHomepage(currentApiName) { api ->
                    homeViewModel.loadAndCancel(api, forceReload = true, fromUI = true)
                }
            }
        },
        onSwitchAccount = {
            activity?.navigate(R.id.action_navigation_global_to_navigation_profile, Bundle())
        },
        onReload = {
            homeViewModel.loadAndCancel(currentApiName, forceReload = true, fromUI = true)
        },
    )

    override fun onDestroyView() {
        (activity as? ComponentActivity)?.detachBackPressedCallback("HomeFragment_BackPress")
        bottomSheetDialog?.ownHide()
        super.onDestroyView()
    }

    private val apiChangeClickListener = View.OnClickListener { view ->
        view.context.selectHomepage(currentApiName) { api ->
            homeViewModel.loadAndCancel(api, forceReload = true, fromUI = true)
        }
        /*val validAPIs = view.context?.filterProviderByPreferredMedia()?.toMutableList() ?: mutableListOf()

        validAPIs.add(0, randomApi)
        validAPIs.add(0, noneApi)
        view.popupMenuNoIconsAndNoStringRes(validAPIs.mapIndexed { index, api -> Pair(index, api.name) }) {
            homeViewModel.loadAndCancel(validAPIs[itemId].name)
        }*/
    }

    private var currentApiName: String? = null
    private var toggleRandomButton = false

    private var bottomSheetDialog: BottomSheetDialog? = null

    var lastSavedHomepage: String? = null

    fun saveHomepageToTV(page: Map<String, HomeViewModel.ExpandableHomepageList>) {
        // No need to update for phone
        if (isLayout(PHONE)) {
            return
        }
        val (name, data) = page.entries.firstOrNull() ?: return
        // Modifying homepage is an expensive operation, and therefore we avoid it at all cost
        if (name == lastSavedHomepage) {
            return
        }
        Log.i(TAG, "Adding programs $name to TV")
        lastSavedHomepage = name
        ioSafe {
            // empty the channel
            deleteAll()
            // insert the program from first array
            addMovies(data.list.list)
        }
    }

    override fun fixLayout(view: View) {
        fixSystemBarsPadding(
            view,
            padTop = false,
            padBottom = isLandscape(),
            padLeft = isLayout(TV or EMULATOR)
        )

        // Fix grid
        configEvent.invoke()
    }

    @SuppressLint("SetTextI18n")
    override fun onBindingCreated(binding: FragmentHomeBinding) {
        context?.let { HomeChildItemAdapter.updatePosterSize(it) }
        (activity as? ComponentActivity)?.attachBackPressedCallback("HomeFragment_BackPress") {
            handleTvBackPress(this)
        }
        binding.apply {
            //homeChangeApiLoading.setOnClickListener(apiChangeClickListener)
            //homeChangeApiLoading.setOnClickListener(apiChangeClickListener)
            homeApiFab.setOnClickListener(apiChangeClickListener)
            homeApiFab.setOnLongClickListener {
                if (currentApiName == noneApi.name) return@setOnLongClickListener false
                homeViewModel.loadAndCancel(currentApiName, forceReload = true, fromUI = true)
                showToast(R.string.action_reload, Toast.LENGTH_SHORT)
                true
            }
            homeChangeApi.setOnClickListener(apiChangeClickListener)
            homeSwitchAccount.setOnClickListener {
                activity?.navigate(R.id.action_navigation_global_to_navigation_profile, Bundle())
            }

            val homeMasterAdapter = HomeParentItemAdapterPreview(
                homeViewModel, accountViewModel
            )
            homeMasterRecycler.setRecycledViewPool(ParentItemAdapter.sharedPool)
            homeMasterRecycler.adapter = homeMasterAdapter
            homeCompose.setContent {
                val actions = homeComposeActions()
                MiraHomeScreen(
                    state = miraState.value,
                    actions = MiraHomeActions(
                        onPlay = { item -> miraLookup[item.id]?.let { actions.onPlay(it) } },
                        onAddToList = { item -> miraLookup[item.id]?.let { actions.onAddToList(it) } },
                        onOpen = { item -> miraLookup[item.id]?.let { actions.onOpen(it) } },
                        onSeeAll = { name ->
                            miraSections.firstOrNull { it.name == name }
                                ?.let { actions.onSeeAll(it) }
                                ?: actions.onSearch(name)
                        },
                        onChip = { name ->
                            miraSections.firstOrNull { it.name == name }
                                ?.let { actions.onSeeAll(it) }
                                ?: actions.onSearch(name)
                        },
                        onRetry = { actions.onReload() },
                        onEmptyAction = { actions.onSwitchSource() },
                        onSearch = { activity?.navigate(R.id.navigation_search, Bundle()) },
                    )
                )
            }

            // The red dot carries source, account and reload, so the sheet's Home has no FAB.
            homeApiFab.isVisible = false

            homePreviewReloadProvider.setOnClickListener {
                homeViewModel.loadAndCancel(
                    homeViewModel.apiName.value ?: noneApi.name,
                    forceReload = true,
                    fromUI = true
                )
                showToast(R.string.action_reload, Toast.LENGTH_SHORT)
            }

            homePreviewSearchButton.setOnClickListener { _ ->
                // Open blank screen.
                homeViewModel.queryTextSubmit("")
            }

            homePreviewSettingsButton.setOnClickListener { view ->
                val apiName = homeViewModel.apiName.value
                val plugin = APIHolder.getApiFromNameNull(apiName)
                    ?.sourcePlugin?.let { PluginManager.plugins[it] } as? Plugin
                val openSettings = plugin?.openSettings
                if (openSettings != null) {
                    try {
                        val activityContext = view.context.getActivity() ?: view.context
                        openSettings.invoke(activityContext)
                    } catch (e: Throwable) {
                        logError(e)
                    }
                }
            }

            // Load value for toggling Tv layout real time clock. Hide by default at startup
            // set visibility first, to apply a scroll effect later
            context?.let {
                if (isLayout(TV)) {
                    val settingsManager = PreferenceManager.getDefaultSharedPreferences(it)
                    val toggleClock =
                        settingsManager.getBoolean(
                            getString(R.string.tv_layout_clock_key),
                            false
                        )
                    binding.homeClock.isVisible = toggleClock
                } else {
                    binding.homeClock.isVisible = false
                }
            }


            homeMasterRecycler.addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                    if (isLayout(PHONE)) {
                        // Fab is only relevant to Phone
                        if (dy > 0) { //check for scroll down
                            homeApiFab.shrink() // hide
                            homeRandom.shrink()
                        } else if (dy < -5) {
                            if (isLayout(PHONE)) {
                                homeApiFab.extend() // show
                                homeRandom.extend()
                            }
                        }
                    } else {
                        // Header scrolling is only relevant to TV/Emulator

                        val view = recyclerView.findViewHolderForAdapterPosition(0)?.itemView
                        val scrollParent = binding.homeApiHolder

                        if (view == null) {
                            // The first view is not visible, so we can assume we have scrolled past it
                            scrollParent.isVisible = false
                        } else {
                            // A bit weird, but this is a major limitation we are working around here
                            // 1. We cant have a real parent to the recyclerview as android cant layout that without lagging
                            // 2. We cant put the view in the recyclerview, as it should always be shown
                            // 3. We cant mirror the view in the recyclerview as then it causes focus issues when swaping out the mirror view
                            //
                            // This means that if we want to have a parent view to the recyclerview we are out of luck
                            // Instead this uses getLocationInWindow to calculate how much the view should be scrolled
                            // as recyclerView has no scrollY (always 0)
                            //
                            // Then it manually "scrolls" it to the correct position
                            //
                            // Hopefully getLocationInWindow acts correctly on all devices
                            val rect = IntArray(2)
                            view.getLocationInWindow(rect)
                            scrollParent.isVisible = true
                            scrollParent.translationY = rect[1].toFloat() - 60.toPx

                            // Move the TV layout real time clock out of the way too
                            // We check if we have the correct layout and if the clock is enabled
                            if(isLayout(TV) && binding.homeClock.isVisible) {
                                val scrollParent = binding.homeClock

                                val rect = IntArray(2)
                                view.getLocationInWindow(rect)
                                scrollParent.isVisible = true
                                scrollParent.translationY = rect[1].toFloat() - 60.toPx
                            }
                        }
                    }
                    super.onScrolled(recyclerView, dx, dy)
                    updateTvRailFocus()
                }
            })

            homeMasterRecycler.doOnLayout { updateTvRailFocus() }

        }

        //Load value for toggling Random button. Hide at startup
        context?.let {
            val settingsManager = PreferenceManager.getDefaultSharedPreferences(it)
            toggleRandomButton =
                settingsManager.getBoolean(
                    getString(R.string.random_button_key),
                    false
                )
            binding.homeRandom.visibility = View.GONE
            binding.homeRandomButtonTv.visibility = View.GONE
        }

        observe(homeViewModel.resumeWatching) { items ->
            homeComposeState.resume = items
            // Continue Watching / personalization read resume at publish
            // time; without this the Mira page kept the stale list until
            // the provider sections happened to change.
            publishMiraHome(miraSections, miraScreenState)
        }

        // The first run installs the sources in the background, after this page has already asked
        // and been told there is none. When it finishes, ask again instead of leaving "no source"
        // on the screen until the person navigates away and comes back.
        viewLifecycleOwner.lifecycleScope.launch {
            MiraFirstRun.finished.collect { done ->
                if (!done) return@collect
                // Asking again with the name the screen already holds asks for "None" again:
                // when the page was built there was no source at all, so that is what it
                // stored. Pick a real one now that the install has put some in place.
                // The install rebuilds the activity, and this screen can be recreated before
                // the freshly installed sources have registered themselves, so one ask can
                // still find none. Keep asking for a while instead of settling for "None":
                // settling also saved "None" as the home page, which kept Home empty on
                // every later launch.
                repeat(30) {
                    val current = homeViewModel.apiName.value
                    if (current != null && current != noneApi.name) return@collect
                    val pick = context?.filterProviderByPreferredMedia()?.firstOrNull()?.name
                    if (pick != null) {
                        homeViewModel.loadAndCancel(pick, forceReload = true, fromUI = true)
                        return@collect
                    }
                    delay(2_000)
                }
            }
        }

        observe(homeViewModel.apiName) { apiName ->
            currentApiName = apiName
            val displayApiName = context?.getDisplayName(apiName) ?: apiName
            binding.apply {
                homeApiFab.text = displayApiName
                homeChangeApi.text = displayApiName
                homePreviewReloadProvider.isGone = (apiName == noneApi.name)
                homePreviewSearchButton.isGone = (apiName == noneApi.name)
            }
        }

        observe(homeViewModel.page) { data ->
            // On a phone the MIRA Home draws every state itself, so the stock shimmer, spinner and
            // error card never appear there; the Compose view is the whole screen.
            val miraHome = isLayout(PHONE)
            binding.homeCompose.isVisible = miraHome
            binding.apply {
                if (miraHome) {
                    homeLoading.isVisible = false
                    homeLoadingError.isVisible = false
                    homeLoadingShimmer.stopShimmer()
                    homeMasterRecycler.isInvisible = true
                }
                if (isLayout(TV or EMULATOR)) {
                    val plugin = APIHolder.getApiFromNameNull(homeViewModel.apiName.value)
                        ?.sourcePlugin?.let { PluginManager.plugins[it] } as? Plugin
                    homePreviewSettingsButton.isGone = plugin?.openSettings == null
                }
                
                when (data) {
                    is Resource.Success -> {
                        val d = data.value
                        (homeMasterRecycler.adapter as? ParentItemAdapter)?.submitList(d.values.map {
                            it.copy(
                                list = it.list.copy(list = it.list.list.toMutableList())
                            )
                        })

                        saveHomepageToTV(d)

                        homeLoading.isVisible = false
                        homeLoadingError.isVisible = false
                        val useComposeHome = !isLayout(TV)
                        homeMasterRecycler.isVisible = !useComposeHome
                        homeCompose.isVisible = useComposeHome
                        if (useComposeHome) {
                            refreshHomeLayout()
                            val sections = d.values.map { expandable ->
                                HomeSection(
                                    name = expandable.list.name,
                                    items = expandable.list.list.filter { item ->
                                        !isHiddenItem(item)
                                    }.toList(),
                                    hasNext = expandable.hasNext,
                                    source = expandable,
                                )
                            }
                            homeComposeState.sourceName = homeViewModel.apiName.value
                            if (hideWeakTitles()) {
                                // The filter is suspend (ratings may come from a network source), so it runs in a coroutine.
                                viewLifecycleOwner.lifecycleScope.launch {
                                    val filtered =
                                        QualityFilter.filterSections(sections, ratingSource)
                                    homeComposeState.sections = filtered
                                    homeComposeState.screenState = screenStateFor(filtered.isEmpty())
                                    // Without this the page sat on its skeleton forever whenever
                                    // the quality filter was on.
                                    publishMiraHome(filtered, homeComposeState.screenState)
                                }
                            } else {
                                homeComposeState.sections = sections
                                homeComposeState.screenState = screenStateFor(sections.isEmpty())
                                publishMiraHome(sections, homeComposeState.screenState)
                            }
                        }
                        homeLoadingShimmer.stopShimmer()

                        //home_loaded?.isVisible = true
                        if (toggleRandomButton) {
                            val distinct = d.values
                                .flatMap { it.list.list }
                                .distinctBy { it.url }
                            val hasItems = distinct.isNotEmpty()
                            val isPhone = isLayout(PHONE)
                            val randomClickListener = View.OnClickListener {
                                distinct.randomOrNull()?.let { activity.loadSearchResult(it) }
                            }

                            homeRandom.isVisible = isPhone && hasItems
                            homeRandom.setOnClickListener(randomClickListener)
                            homeRandomButtonTv.isVisible = !isPhone && hasItems
                            homeRandomButtonTv.setOnClickListener(randomClickListener)
                        } else {
                            homeRandom.isGone = true
                            homeRandomButtonTv.isGone = true
                        }
                    }
                    //Open browser directly, without a menu.
                    is Resource.Failure -> {
                        homeLoadingShimmer.stopShimmer()
                        if (miraHome) {
                            homeComposeState.screenState = HomeScreenState.ERROR
                            publishMiraHome(emptyList(), HomeScreenState.ERROR)
                        }
                        homeReloadConnectionerror.setOnClickListener(apiChangeClickListener)
                        homeReloadConnectionOpenInBrowser.setOnClickListener {
                            val currentApi = currentApiName?.let { getApiFromNameNull(it) }
                                ?: homeViewModel.apiName.value?.let { getApiFromNameNull(it) }
                            val mainUrl = currentApi?.mainUrl
                            if (!mainUrl.isNullOrBlank()) {
                                context?.openBrowser(mainUrl)
                            }
                        }

                        homeLoading.isVisible = false
                        homeLoadingError.isVisible = !miraHome
                        homeMasterRecycler.isInvisible = true

                        // Based on https://github.com/recloudstream/cloudstream/pull/1438
                        val hasNoNetworkConnection = context?.isNetworkAvailable() == false
                        val isNetworkError = data.isNetworkError

                        // Show the downloads button if we have any sort of network shenanigans
                        homeReloadConnectionGoToDownloads.isVisible =
                            hasNoNetworkConnection || isNetworkError

                        // Only hide the open in browser button if we know this is not network shenanigans related to cs3
                        homeReloadConnectionOpenInBrowser.isGone = hasNoNetworkConnection

                        resultErrorText.text = if (hasNoNetworkConnection) {
                            getString(R.string.no_internet_connection)
                        } else {
                            data.errorString
                        }

                        homeReloadConnectionGoToDownloads.setOnClickListener {
                            activity.navigate(R.id.navigation_downloads)
                        }

                        (homeMasterRecycler.adapter as? ParentItemAdapter)?.apply {
                            submitList(null)
                            clearState()
                        }
                    }

                    is Resource.Loading -> {
                        if (miraHome) {
                            homeComposeState.screenState = HomeScreenState.LOADING
                            publishMiraHome(emptyList(), HomeScreenState.LOADING)
                        }
                        if (!miraHome) homeLoadingShimmer.startShimmer()
                        homeLoading.isVisible = !miraHome
                        homeLoadingError.isVisible = false
                        homeMasterRecycler.isInvisible = true
                        (homeMasterRecycler.adapter as? ParentItemAdapter)?.apply {
                            submitList(null)
                            clearState()
                        }
                        //home_loaded?.isVisible = false
                    }
                }
            }
        }

        observeNullable(homeViewModel.popup) { item ->
            if (item == null) {
                bottomSheetDialog?.dismissSafe()
                bottomSheetDialog = null
                return@observeNullable
            }

            // don't recreate
            if (bottomSheetDialog != null) {
                return@observeNullable
            }

            val (items, delete) = item

            bottomSheetDialog = activity?.loadHomepageList(items, expandCallback = {
                homeViewModel.expandAndReturn(it)
            }, dismissCallback = {
                homeViewModel.popup(null)
                bottomSheetDialog = null
            }, deleteCallback = delete)
        }

        homeViewModel.reloadStored()
        homeViewModel.loadAndCancel(DataStoreHelper.currentHomePage, false)
        //loadHomePage(false)

        // nice profile pic on homepage
        //home_profile_picture_holder?.isVisible = false
        // just in case

        //TODO READD THIS
        /*for (syncApi in OAuth2Apis) {
            val login = SyncAPI2.loginInfo()
            val pic = login?.profilePicture
            if (home_profile_picture?.setImage(
                    pic,
                    errorImageDrawable = errorProfilePic
                ) == true
            ) {
                home_profile_picture_holder?.isVisible = true
                break
            }
        }*/
    }

    private fun updateTvRailFocus() {
        if (!isLayout(TV or EMULATOR)) return
        // home_api_holder is glued to the header row's top by the mirror logic in
        // the scroll listener above. Only target the provider button while the
        // holder is actually on screen; once the header scrolls off (y < 0) let
        // the rail fall back to default focus search so RIGHT enters content rows
        val holder = binding?.homeApiHolder
        val target =
            if (holder != null && holder.isVisible && holder.y >= 0f) R.id.home_change_api
            else View.NO_ID
        val rail = activity?.findViewById<View>(R.id.nav_rail_view) ?: return
        rail.nextFocusRightId = target
        for (focusView in arrayOf(
            R.id.navigation_downloads,
            R.id.navigation_home,
            R.id.navigation_search,
            R.id.navigation_library,
            R.id.navigation_settings,
        )) {
            rail.findViewById<View>(focusView)?.nextFocusRightId = target
        }
    }

    private fun handleTvBackPress(helper: BackPressedCallbackHelper.CallbackHelper) {
        // Only apply custom behavior on TV interface
        if (!isLayout(TV)) {
            helper.runDefault()
            return
        }
        val currentFocus = activity?.currentFocus ?: run {
            helper.runDefault()
            return
        }
        // isInsideRecycle is true when focus is inside home_master_recycler
        var parent = currentFocus.parent
        var isInsideRecycler = false
        while (parent != null) {
            if (parent is View && parent.id == R.id.home_master_recycler) {
                isInsideRecycler = true
                break
            }
            parent = parent.parent
        }
        when {
            // Case 1: Focus is within plugin content -> Move to plugin selector
            isInsideRecycler -> {
                binding?.homeMasterRecycler?.scrollToPosition(0)
                // Defer focus request until after scroll ends
                binding?.homeChangeApi?.post {
                    binding?.homeChangeApi?.requestFocus()
                }
            }
            // Case 2: Focus is on plugin selector or nearby buttons -> Move to home navigation
            currentFocus.id == R.id.home_change_api ||
            currentFocus.id == R.id.home_preview_reload_provider ||
            currentFocus.id == R.id.home_preview_search_button -> {
                activity?.findViewById<View>(R.id.navigation_home)?.requestFocus()
            }
            // Case 3: Any other location -> Use default back behavior
            else -> helper.runDefault()
        }
    }
}
