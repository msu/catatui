package edu.montana.catai

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

// Runs while an answer comes and catai is not on the screen (lib/answer_keep_alive.dart). Android freezes an app
// that is not visible, and a frozen app cannot read the stream of the answer. The type is shortService: Android
// gives it about 3 minutes, which is the time limit of an answer in the app.
class AnswerKeepAliveService : Service() {
    companion object {
        private const val CHANNEL = "answers"
        private const val ID = 2

        // Android ends the app when a service that was started with startForegroundService is stopped before it
        // called startForeground. An answer can end a few milliseconds after the start. So stop() only stops a
        // service that runs; a service that still starts sees `wanted` and stops itself after startForeground.
        @Volatile private var wanted = false
        @Volatile private var running: AnswerKeepAliveService? = null

        fun start(context: Context) {
            wanted = true
            val intent = Intent(context, AnswerKeepAliveService::class.java)
            // Android refuses the start when the app is already in the background (ForegroundServiceStartNotAllowedException).
            // Then the answer stops as before, and the chat offers Continue.
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
            } catch (_: Exception) {
                wanted = false
            }
        }

        fun stop(context: Context) {
            wanted = false
            running?.stopSelf()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Answers", NotificationManager.IMPORTANCE_LOW))
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val notification = builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("CatChat is answering")
            .setContentText("catai gets the rest of the answer.")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            } else {
                startForeground(ID, notification)
            }
        } catch (_: Exception) {
            stopSelf()
            return START_NOT_STICKY
        }
        running = this
        if (!wanted) stopSelf()
        return START_NOT_STICKY
    }

    // Android 14 and later: the 3 minutes are over. A service that does not stop here is an "app not responding" error.
    override fun onDestroy() {
        if (running === this) running = null
        super.onDestroy()
    }

    override fun onTimeout(startId: Int) {
        stopSelf()
    }
}
