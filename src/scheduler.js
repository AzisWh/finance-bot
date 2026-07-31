// src/scheduler.js
// Schedules the automatic monthly report using node-cron.
// Fires on the 1st of every month at 08:00 in the server's local timezone.
// Sends the previous month's report to the whitelisted chat.

import cron from "node-cron";
import { buildReport } from "./report.js";

// onReport is an async function (chatId, text) => void provided by bot.js.
export function startScheduler({ chatId, onReport, timezone }) {
  const tz = timezone || process.env.TZ || "Asia/Jakarta";

  // 0 8 1 * * = at 08:00 on day-of-month 1.
  const task = cron.schedule(
    "0 8 1 * *",
    async () => {
      try {
        const text = buildReport(); // defaults to previous month near the 1st
        await onReport(chatId, text);
        console.log(`[scheduler] monthly report sent to ${chatId}`);
      } catch (err) {
        console.error("[scheduler] failed to send monthly report:", err);
      }
    },
    { timezone: tz }
  );

  console.log(`[scheduler] monthly report scheduled for day 1 @ 08:00 (${tz})`);
  return task;
}
