// Optional outbound webhook dispatcher (Discord / Slack / Telegram relay).
// No-op when ADMIN_ALERT_WEBHOOK_URL is not configured.

export interface OpsAlertPayload {
  severity: 'info' | 'warn' | 'critical';
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export async function sendOptionalOpsAlert(alert: OpsAlertPayload): Promise<boolean> {
  const webhookUrl = Deno.env.get('ADMIN_ALERT_WEBHOOK_URL')?.trim();
  if (!webhookUrl) {
    return false;
  }

  const badge =
    alert.severity === 'critical' ? '[CRITICAL]' : alert.severity === 'warn' ? '[WARN]' : '[INFO]';
  const textLine = `${badge} Ponte Jevi · ${alert.title}\n${alert.message}`;

  // Compatible with Slack (`text`), Discord (`content`), and generic JSON webhook receivers
  const body = {
    text: textLine,
    content: textLine,
    source: 'ponte-jevi-ops',
    severity: alert.severity,
    title: alert.title,
    message: alert.message,
    metadata: alert.metadata ?? {},
    timestamp: new Date().toISOString(),
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}
