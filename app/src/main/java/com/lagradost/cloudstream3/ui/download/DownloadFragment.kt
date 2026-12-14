package com.lagradost.cloudstream3.ui.download

import android.app.Activity
import android.app.Dialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
import android.os.Build
import android.text.format.Formatter.formatShortFileSize
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.widget.doOnTextChanged
import androidx.fragment.app.activityViewModels
import com.lagradost.cloudstream3.CommonActivity.showToast
import com.mira.app.R
import com.mira.app.databinding.FragmentDownloadsBinding
import com.mira.app.databinding.StreamInputBinding
import com.lagradost.cloudstream3.isEpisodeBased
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.mvvm.safe
import com.lagradost.cloudstream3.mvvm.observe
import com.lagradost.cloudstream3.mvvm.observeNullable
import com.lagradost.cloudstream3.ui.BaseFragment
import com.lagradost.cloudstream3.ui.download.DownloadButtonSetup.handleDownloadClick
import com.lagradost.cloudstream3.ui.download.queue.DownloadQueueViewModel
import com.lagradost.cloudstream3.ui.player.BasicLink
import com.lagradost.cloudstream3.ui.player.GeneratorPlayer
import com.lagradost.cloudstream3.ui.player.LinkGenerator
import com.lagradost.cloudstream3.ui.player.OfflinePlaybackHelper.playUri
import com.lagradost.cloudstream3.ui.result.FOCUS_SELF
import com.lagradost.cloudstream3.ui.result.setLinearListLayout
import com.lagradost.cloudstream3.ui.settings.Globals.EMULATOR
import com.lagradost.cloudstream3.ui.settings.Globals.TV
import android.view.ViewGroup
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import com.lagradost.cloudstream3.ui.mira.MiraDownloadRow
import com.lagradost.cloudstream3.ui.mira.MiraDownloads
import com.lagradost.cloudstream3.ui.settings.Globals.PHONE
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.ui.settings.Globals.isLandscape
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.ui.settings.SettingsFragmentScreen.launchSafe
import com.lagradost.cloudstream3.utils.AppContextUtils.loadResult
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.attachBackPressedCallback
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.detachBackPressedCallback
import com.lagradost.cloudstream3.utils.DOWNLOAD_EPISODE_CACHE
import com.lagradost.cloudstream3.utils.DataStore.getFolderName
import com.lagradost.cloudstream3.utils.UIHelper.dismissSafe
import com.lagradost.cloudstream3.utils.UIHelper.fixSystemBarsPadding
import com.lagradost.cloudstream3.utils.UIHelper.hideKeyboard
import com.lagradost.cloudstream3.utils.UIHelper.navigate
import com.lagradost.cloudstream3.utils.UIHelper.setAppBarNoScrollFlagsOnTV
import com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
import java.net.URI

const val DOWNLOAD_NAVIGATE_TO = "downloadpage"

class DownloadFragment : BaseFragment<FragmentDownloadsBinding>(
    BaseFragment.BindingCreator.Inflate(FragmentDownloadsBinding::inflate)
) {

    private val downloadViewModel: DownloadViewModel by activityViewModels()
    private val downloadQueueViewModel: DownloadQueueViewModel by activityViewModels()

    private fun View.setLayoutWidth(weight: Long) {
        val param = LinearLayout.LayoutParams(
            0,
            LinearLayout.LayoutParams.MATCH_PARENT,
            maxOf((weight / 1000000000f), 0.1f) // 100mb
        )
        this.layoutParams = param
    }

    override fun onResume() {
        super.onResume()
        // Downloads change while the user is elsewhere (queue, player, result
        // page); always re-read the real list when this screen comes back.
        context?.let { downloadViewModel.updateHeaderList(it) }
    }

    override fun onDestroyView() {
        activity?.detachBackPressedCallback("Downloads")
        super.onDestroyView()
    }

    override fun fixLayout(view: View) {
        fixSystemBarsPadding(
            view,
            padBottom = isLandscape(),
            padLeft = isLayout(TV or EMULATOR)
        )
    }

    override fun onBindingCreated(binding: FragmentDownloadsBinding) {
        hideKeyboard()
        if (isLayout(PHONE)) {
            showComposeDownloads(binding)
            return
        }
        binding.downloadAppbar.setAppBarNoScrollFlagsOnTV()
        binding.downloadDeleteAppbar.setAppBarNoScrollFlagsOnTV()

        observe(downloadViewModel.headerCards) { cards ->
            when (cards) {
                is Resource.Success -> {
                    (binding.downloadList.adapter as? DownloadAdapter)?.submitList(cards.value)
                    binding.textNoDownloads.isVisible = cards.value.isEmpty()
                    binding.downloadLoading.isVisible = false
                    binding.downloadList.isVisible = true
                }

                is Resource.Loading -> {
                    binding.downloadList.isVisible = false
                    binding.downloadLoading.isVisible = true
                }

                is Resource.Failure -> {
                    binding.downloadList.isVisible = true
                    binding.downloadLoading.isVisible = false
                }
            }
        }

        observe(downloadViewModel.availableBytes) {
            updateStorageInfo(
                binding.root.context,
                it,
                R.string.free_storage,
                binding.downloadFreeTxt,
                binding.downloadFree
            )
        }
        observe(downloadViewModel.usedBytes) {
            updateStorageInfo(
                binding.root.context,
                it,
                R.string.used_storage,
                binding.downloadUsedTxt,
                binding.downloadUsed
            )

            val hasBytes = it > 0
            if (hasBytes) {
                binding.downloadLoadingBytes.stopShimmer()
            } else binding.downloadLoadingBytes.startShimmer()

            binding.downloadBytesBar.isVisible = hasBytes
            binding.downloadLoadingBytes.isGone = hasBytes
        }
        observe(downloadViewModel.downloadBytes) {
            updateStorageInfo(
                binding.root.context,
                it,
                R.string.app_storage,
                binding.downloadAppTxt,
                binding.downloadApp
            )
        }
        observe(downloadQueueViewModel.childCards) { cards ->
            val size = cards.currentDownloads.size + cards.queue.size
            val context = binding.root.context
            val baseText = context.getString(R.string.download_queue)
            binding.downloadQueueText.text = if (size > 0) {
                "$baseText (${cards.currentDownloads.size}/$size)"
            } else {
                baseText
            }
        }

        observe(downloadViewModel.selectedBytes) {
            updateDeleteButton(downloadViewModel.selectedItemIds.value?.count() ?: 0, it)
        }

        binding.apply {
            btnDelete.setOnClickListener { view ->
                downloadViewModel.handleMultiDelete(view.context ?: return@setOnClickListener)
            }

            btnCancel.setOnClickListener {
                downloadViewModel.cancelSelection()
            }

            btnToggleAll.setOnClickListener {
                val allSelected = downloadViewModel.isAllHeadersSelected()
                if (allSelected) {
                    downloadViewModel.clearSelectedItems()
                } else {
                    downloadViewModel.selectAllHeaders()
                }
            }
        }

        observeNullable(downloadViewModel.selectedItemIds) { selection ->
            val isMultiDeleteState = selection != null
            val adapter = binding.downloadList.adapter as? DownloadAdapter
            adapter?.setIsMultiDeleteState(isMultiDeleteState)
            binding.downloadDeleteAppbar.isVisible = isMultiDeleteState
            binding.downloadAppbar.isGone = isMultiDeleteState

            if (selection == null) {
                activity?.detachBackPressedCallback("Downloads")
                return@observeNullable
            }
            activity?.attachBackPressedCallback("Downloads") {
                downloadViewModel.cancelSelection()
            }
            updateDeleteButton(selection.count(), downloadViewModel.selectedBytes.value ?: 0L)

            binding.btnDelete.isVisible = selection.isNotEmpty()
            binding.selectItemsText.isVisible = selection.isEmpty()

            val allSelected = downloadViewModel.isAllHeadersSelected()
            if (allSelected) {
                binding.btnToggleAll.setText(R.string.deselect_all)
            } else binding.btnToggleAll.setText(R.string.select_all)
        }

        val adapter = DownloadAdapter(
            { click -> handleItemClick(click) },
            { click ->
                if (click.action == DOWNLOAD_ACTION_DELETE_FILE) {
                    context?.let { ctx ->
                        downloadViewModel.handleSingleDelete(ctx, click.data.id)
                    }
                } else handleDownloadClick(click)
            },
            { itemId, isChecked ->
                if (isChecked) {
                    downloadViewModel.addSelected(itemId)
                } else downloadViewModel.removeSelected(itemId)
            }
        )

        binding.downloadList.apply {
            setHasFixedSize(true)
            setItemViewCacheSize(20)
            this.adapter = adapter
            setLinearListLayout(
                isHorizontal = false,
                nextRight = FOCUS_SELF,
                nextDown = R.id.download_queue_button,
            )
        }

        binding.apply {
            openLocalVideoButton.apply {
                isGone = isLayout(TV)
                setOnClickListener { openLocalVideo() }
            }
            downloadStreamButton.apply {
                isGone = isLayout(TV)
                setOnClickListener { showStreamInputDialog(it.context) }
            }

            downloadQueueButton.setOnClickListener {
                activity?.navigate(R.id.action_navigation_global_to_navigation_download_queue)
            }

            downloadStreamButtonTv.isFocusableInTouchMode = isLayout(TV)
            downloadAppbar.isFocusableInTouchMode = isLayout(TV)

            downloadStreamButtonTv.setOnClickListener { showStreamInputDialog(it.context) }
            steamImageviewHolder.isVisible = isLayout(TV)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            binding.downloadList.setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
                handleScroll(scrollY - oldScrollY)
            }
        }

        context?.let { downloadViewModel.updateHeaderList(it) }
    }

    /**
     * The downloads screen in the identity. Same downloader, same delete flow, same selection
     * rules; only the view is ours. The list is rebuilt from the same LiveData the old adapter
     * used, so nothing here can disagree with what is actually on the phone.
     */
    private fun showComposeDownloads(binding: FragmentDownloadsBinding) {
        val ctx = context ?: return
        var headers by mutableStateOf<List<VisualDownloadCached.Header>>(emptyList())
        var loading by mutableStateOf(true)
        var selected by mutableStateOf<Set<Int>?>(null)
        var usedBytes by mutableStateOf(0L)
        var freeBytes by mutableStateOf(0L)
        var appBytes by mutableStateOf(0L)

        observe(downloadViewModel.headerCards) { cards ->
            when (cards) {
                is Resource.Success -> {
                    headers = cards.value.orEmpty()
                    loading = false
                }
                is Resource.Loading -> loading = headers.isEmpty()
                is Resource.Failure -> loading = false
            }
        }
        // The phone path used to return before ever asking for the list, so a
        // fresh entry showed a false empty screen. Load it now.
        downloadViewModel.updateHeaderList(ctx)
        observeNullable(downloadViewModel.selectedItemIds) { selection ->
            selected = selection
        }
        observe(downloadViewModel.usedBytes) { usedBytes = it }
        observe(downloadViewModel.availableBytes) { freeBytes = it }
        observe(downloadViewModel.downloadBytes) { appBytes = it }

        val compose = ComposeView(ctx).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setContent {
                val rows = headers.map { header ->
                    val partial = header.totalBytes > 0 &&
                            header.currentBytes + 1024L < header.totalBytes
                    MiraDownloadRow(
                        id = header.data.id,
                        name = header.data.name,
                        poster = header.data.poster,
                        detail = formatShortFileSize(ctx, header.currentBytes) + " / " +
                                formatShortFileSize(ctx, header.totalBytes),
                        progress = if (partial) {
                            (header.currentBytes.toFloat() / header.totalBytes.toFloat())
                                .coerceIn(0f, 1f)
                        } else {
                            null
                        },
                        status = when (header.status) {
                            VideoDownloadManager.DownloadType.IsDownloading ->
                                getString(R.string.mira_downloads_status_downloading)
                            VideoDownloadManager.DownloadType.IsPending ->
                                getString(R.string.mira_downloads_status_pending)
                            VideoDownloadManager.DownloadType.IsPaused,
                            VideoDownloadManager.DownloadType.IsStopped ->
                                getString(R.string.mira_downloads_status_paused)
                            VideoDownloadManager.DownloadType.IsFailed ->
                                getString(R.string.mira_downloads_status_failed)
                            VideoDownloadManager.DownloadType.IsDone ->
                                getString(R.string.mira_downloads_status_done)
                            null -> null
                        },
                        failed = header.status ==
                                VideoDownloadManager.DownloadType.IsFailed,
                        selected = selected?.contains(header.data.id) == true,
                    )
                }
                MiraDownloads(
                    rows = rows,
                    loading = loading,
                    usedText = getString(R.string.used_storage) + " " + formatShortFileSize(ctx, usedBytes),
                    freeText = getString(R.string.free_storage) + " " + formatShortFileSize(ctx, freeBytes),
                    appText = getString(R.string.app_storage) + " " + formatShortFileSize(ctx, appBytes),
                    usedFraction = if (usedBytes + freeBytes > 0L) {
                        usedBytes.toFloat() / (usedBytes + freeBytes).toFloat()
                    } else {
                        0f
                    },
                    emptyTitle = getString(R.string.mira_downloads_empty_title),
                    emptyBody = getString(R.string.mira_downloads_empty_body),
                    selectedCount = selected?.size ?: 0,
                    allSelected = headers.isNotEmpty() && selected?.size == headers.size,
                    onOpen = { id ->
                        headers.firstOrNull { it.data.id == id }?.let { header ->
                            val child = header.child
                            when {
                                header.data.type.isEpisodeBased() -> handleItemClick(
                                    DownloadHeaderClickEvent(
                                        DOWNLOAD_ACTION_GO_TO_CHILD,
                                        header.data
                                    )
                                )
                                // A downloaded movie plays its local file, the
                                // same path the episode list uses. Online
                                // details only if the file record is missing.
                                child != null -> handleDownloadClick(
                                    DownloadClickEvent(DOWNLOAD_ACTION_PLAY_FILE, child)
                                )
                                else -> handleItemClick(
                                    DownloadHeaderClickEvent(
                                        DOWNLOAD_ACTION_LOAD_RESULT,
                                        header.data
                                    )
                                )
                            }
                        }
                    },
                    onToggleSelect = { id ->
                        if (selected?.contains(id) == true) {
                            downloadViewModel.removeSelected(id)
                        } else {
                            downloadViewModel.addSelected(id)
                        }
                    },
                    onDeleteSelected = { downloadViewModel.handleMultiDelete(ctx) },
                    onCancelSelection = { downloadViewModel.cancelSelection() },
                    onToggleAll = {
                        if (headers.isNotEmpty() && selected?.size == headers.size) {
                            downloadViewModel.clearSelectedItems()
                        } else {
                            downloadViewModel.selectAllHeaders()
                        }
                    },
                )
            }
        }

        (binding.root as? ViewGroup)?.removeAllViews()
        (binding.root as? ViewGroup)?.addView(compose)
    }

    private fun handleItemClick(click: DownloadHeaderClickEvent) {
        when (click.action) {
            DOWNLOAD_ACTION_GO_TO_CHILD -> {
                if (click.data.type.isEpisodeBased()) {
                    val folder =
                        getFolderName(DOWNLOAD_EPISODE_CACHE, click.data.id.toString())
                    activity?.navigate(
                        R.id.action_navigation_downloads_to_navigation_download_child,
                        DownloadChildFragment.newInstance(click.data.name, folder)
                    )
                }
            }

            DOWNLOAD_ACTION_LOAD_RESULT -> {
                activity?.loadResult(click.data.url, click.data.apiName, click.data.name)
            }
        }
    }

    private fun updateDeleteButton(count: Int, selectedBytes: Long) {
        val formattedSize = formatShortFileSize(context, selectedBytes)
        binding?.btnDelete?.text =
            getString(R.string.delete_format).format(count, formattedSize)
    }

    private fun updateStorageInfo(
        context: Context,
        bytes: Long,
        @StringRes stringRes: Int,
        textView: TextView?,
        view: View?
    ) {
        textView?.text = getString(R.string.storage_size_format).format(
            getString(stringRes),
            formatShortFileSize(context, bytes)
        )
        view?.setLayoutWidth(bytes)
    }

    private fun openLocalVideo() {
        val intent = Intent()
            .setAction(Intent.ACTION_GET_CONTENT)
            .setType("video/*")
            .addCategory(Intent.CATEGORY_OPENABLE)
            .addFlags(FLAG_GRANT_READ_URI_PERMISSION) // Request temporary access
        safe {
            videoResultLauncher.launchSafe(
                Intent.createChooser(
                    intent,
                    getString(R.string.open_local_video)
                )
            )
        }
    }

    private fun showStreamInputDialog(context: Context) {
        val dialog = Dialog(context, R.style.AlertDialogCustom)
        val binding = StreamInputBinding.inflate(dialog.layoutInflater)
        dialog.setContentView(binding.root)
        dialog.show()

        var preventAutoSwitching = false
        binding.hlsSwitch.setOnClickListener { preventAutoSwitching = true }

        binding.streamReferer.doOnTextChanged { text, _, _, _ ->
            if (!preventAutoSwitching) activateSwitchOnHls(text?.toString(), binding)
        }

        (activity?.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)?.primaryClip?.getItemAt(
            0
        )?.text?.toString()?.let { copy ->
            val fixedText = copy.trim()
            binding.streamUrl.setText(fixedText)
            activateSwitchOnHls(fixedText, binding)
        }

        binding.applyBtt.setOnClickListener {
            val url = binding.streamUrl.text?.toString()
            if (url.isNullOrEmpty()) {
                showToast(R.string.error_invalid_url, Toast.LENGTH_SHORT)
            } else {
                val referer = binding.streamReferer.text?.toString()
                activity?.navigate(
                    R.id.global_to_navigation_player,
                    GeneratorPlayer.newInstance(
                        LinkGenerator(
                            listOf(BasicLink(url)),
                            extract = true,
                            refererUrl = referer,
                            id = url.hashCode()
                        ), 0
                    )
                )
                dialog.dismissSafe(activity)
            }
        }

        binding.cancelBtt.setOnClickListener {
            dialog.dismissSafe(activity)
        }
    }

    private fun activateSwitchOnHls(text: String?, binding: StreamInputBinding) {
        binding.hlsSwitch.isChecked = safe {
            URI(text).path?.substringAfterLast(".")?.contains("m3u")
        } == true
    }

    private fun handleScroll(dy: Int) {
        if (dy > 0) {
            binding?.downloadStreamButton?.shrink()
        } else if (dy < -5) {
            binding?.downloadStreamButton?.extend()
        }
    }

    // Open local video from files using content provider x safeFile
    private val videoResultLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
        val selectedVideoUri = result.data?.data ?: return@registerForActivityResult
        playUri(activity ?: return@registerForActivityResult, selectedVideoUri)
    }
}
