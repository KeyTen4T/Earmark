package app.earmark.surround

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.IBinder
import android.os.PersistableBundle
import android.os.PowerManager
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

private const val TAG = "EarmarkJob"
private const val DOWNLOADS_JOB = 4201
private const val READY_JOB = 4202
private const val PROGRESS_NOTE = 4201
private const val EVENT_NOTE = 4203
private const val ANY = "any"

private fun Context.scheduler() = getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler
private fun Context.notifications() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

/** Whether the app has a page on the screen. Android only takes some requests then. */
private fun onScreen(): Boolean = ActivityManager.RunningAppProcessInfo().let {
    ActivityManager.getMyMemoryState(it)
    it.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE
}

/** The app's notifications: the progress of downloads, silent, and books that are ready. */
object Notes {
    private const val PROGRESS = "downloads"
    private const val READY = "ready"

    private fun builder(context: Context, channel: String): Notification.Builder {
        val launch = context.packageManager.let {
            it.getLaunchIntentForPackage(context.packageName) ?: it.getLeanbackLaunchIntentForPackage(context.packageName)
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            context.notifications().createNotificationChannels(listOf(
                NotificationChannel(PROGRESS, "Downloads in progress", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
                NotificationChannel(READY, "Books that are ready", NotificationManager.IMPORTANCE_DEFAULT),
            ))
            Notification.Builder(context, channel)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(context)
        }
        builder.setSmallIcon(R.drawable.earmark_note)
        if (launch != null) builder.setContentIntent(PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        return builder
    }

    fun event(context: Context, key: String, title: String, text: String) {
        val note = builder(context, READY).setContentTitle(title).setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build()
        context.notifications().notify(key, EVENT_NOTE, note)
    }

    fun progress(context: Context): Notification {
        val percent = Downloads.percent
        val builder = builder(context, PROGRESS).setContentTitle(Downloads.title).setContentText(Downloads.text)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setCategory(Notification.CATEGORY_PROGRESS)
            .setProgress(100, percent.coerceAtLeast(0), percent < 0)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        return builder.build()
    }
}

/**
 * Keeps the app running while it downloads, and has it started again when it was stopped or there was no network. The
 * downloading itself is JavaScript's (src/downloads/index.ts); this only gives it the time to.
 *
 * On Android 14 and later that is a job the user asked for, which may take hours and shows a notification. Before that
 * it is a foreground service, with an ordinary job behind it to start again.
 */
object Downloads {
    var title = "Downloading"
    var text = ""
    var percent = -1

    /** Nothing is left once JavaScript says so; until then a job that ends early has to come back. */
    @Volatile var wanted = true
    @Volatile var active = false
    @Volatile private var any = false

    fun keep(context: Context, any: Boolean, active: Boolean) {
        wanted = true
        this.active = active
        this.any = any
        if (!active) hideNote(context)
        val there = context.scheduler().allPendingJobs.find { it.id == DOWNLOADS_JOB }
        val same = there != null && (there.extras.getInt(ANY) == 1) == any
        // One that waits out a pause between tries is replaced, but only while Android lets a new one be made as good.
        if (same && (EarmarkJob.isRunning(DOWNLOADS_JOB) || !onScreen())) return
        schedule(context)
    }

    fun schedule(context: Context) {
        val userStarted = Build.VERSION.SDK_INT >= 34 && onScreen()
        // It is refused when the app has just left the screen: an ordinary job is shorter, and comes back.
        if (userStarted && trySchedule(context, true)) return
        trySchedule(context, false)
    }

    private fun trySchedule(context: Context, userStarted: Boolean): Boolean = try {
        val job = JobInfo.Builder(DOWNLOADS_JOB, ComponentName(context, EarmarkJob::class.java))
            .setExtras(PersistableBundle().apply { putInt(ANY, if (any) 1 else 0) })
            .setPersisted(true)
        if (any) job.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        else if (Build.VERSION.SDK_INT >= 28) job.setRequiredNetwork(
            NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) // a VPN over Wi-Fi is Wi-Fi
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
                .build(),
        )
        else job.setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
        if (userStarted && Build.VERSION.SDK_INT >= 34) job.setUserInitiated(true)
        (context.scheduler().schedule(job.build()) == JobScheduler.RESULT_SUCCESS)
            .also { if (!it) Log.w(TAG, "Android refused the download job (user started: $userStarted)") }
    } catch (e: RuntimeException) {
        Log.w(TAG, "The download job could not be made (user started: $userStarted)", e)
        false
    }

    fun note(context: Context, title: String, text: String, percent: Int) {
        this.title = title
        this.text = text
        this.percent = percent
        if (!wanted || !active) return
        if (Build.VERSION.SDK_INT < 34) DownloadService.show(context)
        else if (EarmarkJob.isRunning(DOWNLOADS_JOB)) context.notifications().notify(PROGRESS_NOTE, Notes.progress(context))
    }

    fun done(context: Context) {
        wanted = false
        active = false
        hideNote(context)
        // A running one ends by itself when its JavaScript does.
        if (!EarmarkJob.isRunning(DOWNLOADS_JOB)) context.scheduler().cancel(DOWNLOADS_JOB)
    }

    private fun hideNote(context: Context) {
        if (Build.VERSION.SDK_INT < 34) DownloadService.hide()
    }
}

/** Keeps the app running through a download on Android 13 and older. */
class DownloadService : Service() {
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        starting = false
        try {
            // Always, even if it is over already: Android ends an app that starts one of these and never shows it.
            val note = Notes.progress(this)
            if (Build.VERSION.SDK_INT >= 29) startForeground(PROGRESS_NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(PROGRESS_NOTE, note)
        } catch (e: RuntimeException) {
            Log.w(TAG, "The download service may not run now", e)
            stopSelf()
            return START_NOT_STICKY
        }
        running = this
        if (!shown) { stopSelf(); return START_NOT_STICKY }
        if (awake == null) awake = (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Earmark:download").apply { setReferenceCounted(false) }
        awake?.acquire(WAKE_MS)
        return START_NOT_STICKY // the job is what starts it all again
    }

    override fun onDestroy() {
        if (running === this) running = null
        awake?.release()
        super.onDestroy()
    }

    companion object {
        /** Renewed with every report of progress, so a download that hangs does not keep the phone awake. */
        private const val WAKE_MS = 10 * 60_000L
        private var running: DownloadService? = null
        private var starting = false
        private var shown = false

        fun show(context: Context) = UiThreadUtil.runOnUiThread {
            shown = true
            val service = running
            if (service != null) {
                service.awake?.acquire(WAKE_MS)
                context.notifications().notify(PROGRESS_NOTE, Notes.progress(context))
            } else if (!starting) try {
                val intent = Intent(context, DownloadService::class.java)
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
                starting = true
            } catch (e: RuntimeException) {
                Log.w(TAG, "The download service can't start from the background", e)
            }
        }

        fun hide() = UiThreadUtil.runOnUiThread {
            shown = false
            running?.stopSelf()
        }
    }
}

/** Looks now and then whether the debrid service has finished preparing a book (src/ready-source.ts). */
object ReadyCheck {
    /** What JavaScript asked for while the check was running: scheduling the same job then would end it. */
    @Volatile var next: Long? = null

    fun checkIn(context: Context, ms: Long) {
        if (EarmarkJob.isRunning(READY_JOB)) { next = ms; return }
        val scheduler = context.scheduler()
        if (ms <= 0) { scheduler.cancel(READY_JOB); return }
        try {
            scheduler.schedule(JobInfo.Builder(READY_JOB, ComponentName(context, EarmarkJob::class.java))
                .setMinimumLatency(ms).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build())
        } catch (e: RuntimeException) {
            Log.w(TAG, "The check for books that are ready could not be planned", e)
        }
    }
}

/** Runs one of the app's JavaScript tasks (index.js), starting JavaScript without the app's screens if need be. */
class EarmarkJob : JobService(), HeadlessJsTaskEventListener {
    private class Run(val params: JobParameters) { var task = 0 }

    private val runs = mutableMapOf<Int, Run>()

    override fun onStartJob(params: JobParameters): Boolean {
        val run = Run(params)
        runs[params.jobId] = run
        current[params.jobId] = this
        if (params.jobId == DOWNLOADS_JOB) {
            Downloads.wanted = true
            if (Build.VERSION.SDK_INT >= 34) {
                try {
                    setNotification(params, PROGRESS_NOTE, Notes.progress(this), JOB_END_NOTIFICATION_POLICY_REMOVE)
                } catch (e: RuntimeException) { Log.w(TAG, "The job has no notification", e) }
            }
        } else ReadyCheck.next = null
        val name = if (params.jobId == DOWNLOADS_JOB) "EarmarkDownloads" else "EarmarkReady"
        // The check is a few requests; the downloads take as long as they take.
        val limit = if (params.jobId == DOWNLOADS_JOB) 0L else 120_000L
        withReact { context ->
            if (runs[params.jobId] !== run) return@withReact // ended meanwhile
            val tasks = HeadlessJsTaskContext.getInstance(context)
            tasks.addTaskEventListener(this)
            run.task = tasks.startTask(HeadlessJsTaskConfig(name, Arguments.createMap(), limit, true))
        }
        return true
    }

    private fun withReact(then: (ReactContext) -> Unit) {
        val host = checkNotNull((application as ReactApplication).reactHost)
        host.currentReactContext?.let { return then(it) }
        host.addReactInstanceEventListener(object : ReactInstanceEventListener {
            override fun onReactContextInitialized(context: ReactContext) {
                host.removeReactInstanceEventListener(this)
                UiThreadUtil.runOnUiThread { then(context) }
            }
        })
        host.start()
    }

    /** Android wants the time back: no network any more, or it took too long. */
    override fun onStopJob(params: JobParameters): Boolean {
        forget(params.jobId)
        return if (params.jobId == DOWNLOADS_JOB) Downloads.wanted else true
    }

    override fun onHeadlessJsTaskStart(taskId: Int) = Unit

    override fun onHeadlessJsTaskFinish(taskId: Int) {
        val run = runs.values.find { it.task == taskId } ?: return
        val id = run.params.jobId
        forget(id)
        if (id == DOWNLOADS_JOB) {
            // Still downloading after all (the listener was quick to go on): kept running from here on by a new job.
            val again = Downloads.wanted && Downloads.active
            jobFinished(run.params, Downloads.wanted && !again)
            if (again) Downloads.schedule(applicationContext)
        } else {
            val next = ReadyCheck.next
            jobFinished(run.params, next == null)
            if (next != null) ReadyCheck.checkIn(applicationContext, next)
        }
    }

    private fun forget(id: Int) {
        runs.remove(id)
        if (current[id] === this) current.remove(id)
        if (runs.isEmpty()) (application as ReactApplication).reactHost?.currentReactContext
            ?.let { HeadlessJsTaskContext.getInstance(it).removeTaskEventListener(this) }
    }

    override fun onDestroy() {
        for (id in runs.keys.toList()) forget(id)
        super.onDestroy()
    }

    companion object {
        private val current = java.util.concurrent.ConcurrentHashMap<Int, EarmarkJob>()
        fun isRunning(id: Int) = current.containsKey(id)
    }
}
