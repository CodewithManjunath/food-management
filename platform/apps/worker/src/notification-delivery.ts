import { importPKCS8, SignJWT } from "jose";
import nodemailer from "nodemailer";
import { prisma } from "./db.js";

type NotificationWithUser = {
  id: string;
  channel: "PUSH" | "SMS" | "WHATSAPP" | "EMAIL" | "IN_APP";
  templateKey: string;
  payload: unknown;
  user: { id: string; email: string; phone: string | null; name: string; pushSubscriptions: Array<{ token: string }> };
};

let fcmAccessToken: { value: string; expiresAt: number } | null = null;

async function getFcmAccessToken() {
  if (fcmAccessToken && fcmAccessToken.expiresAt > Date.now() + 60_000) return fcmAccessToken.value;
  const projectId = process.env.FCM_PROJECT_ID;
  const clientEmail = process.env.FCM_CLIENT_EMAIL;
  const privateKey = process.env.FCM_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) throw new Error("FCM provider is not configured");
  const key = await importPKCS8(privateKey, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({
    scope: "https://www.googleapis.com/auth/firebase.messaging",
  }).setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(clientEmail)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json() as { access_token?: string; expires_in?: number };
  if (!response.ok || !data.access_token) throw new Error("FCM access token request failed");
  fcmAccessToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  return data.access_token;
}

function notificationText(notification: NotificationWithUser) {
  const data = notification.payload && typeof notification.payload === "object"
    ? notification.payload as Record<string, unknown>
    : {};
  const title = typeof data.title === "string" ? data.title : "GoodFood update";
  const body = typeof data.message === "string"
    ? data.message
    : notification.templateKey === "contribution_receipt"
      ? `Your contribution receipt ${String(data.receiptNumber || "")} is ready in your GoodFood account.`
      : notification.templateKey === "impact_report"
        ? `Impact report (${String(data.period || "period").toLowerCase()}): ${String(data.mealsSaved || 0)} estimated meals saved, ${String(data.kgDiverted || 0)} kg diverted, and ${String(data.co2KgSaved || 0)} kg CO2 avoided.`
      : "There is an update in your GoodFood account.";
  return { title, body };
}

async function sendEmail(notification: NotificationWithUser) {
  const host = process.env.SMTP_HOST;
  const from = process.env.EMAIL_FROM;
  if (!host || !from) throw new Error("Email provider is not configured");
  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    ...(process.env.SMTP_USER ? {
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || "" },
    } : {}),
  });
  const { title, body } = notificationText(notification);
  await transporter.sendMail({
    from,
    to: notification.user.email,
    subject: title,
    text: `${body}\n\nSign in to GoodFood to view your account.`,
  });
}

async function sendSms(notification: NotificationWithUser) {
  const key = process.env.MSG91_AUTH_KEY;
  const flow = process.env.MSG91_FLOW_ID;
  const sender = process.env.MSG91_SENDER_ID;
  if (!key || !flow || !sender) throw new Error("SMS provider is not configured");
  if (!notification.user.phone) throw new Error("User has no phone number for SMS");
  const { body } = notificationText(notification);
  const response = await fetch("https://control.msg91.com/api/v5/flow", {
    method: "POST",
    headers: { authkey: key, "content-type": "application/json" },
    body: JSON.stringify({
      template_id: flow,
      sender,
      recipients: [{ mobiles: notification.user.phone.replace(/[^\d]/g, ""), message: body.slice(0, 1000) }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`SMS provider failed with HTTP ${response.status}`);
}

async function sendWhatsApp(notification: NotificationWithUser) {
  const endpoint = process.env.WHATSAPP_ENDPOINT;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!endpoint || !token) throw new Error("WhatsApp provider is not configured");
  if (!notification.user.phone) throw new Error("User has no phone number for WhatsApp");
  const { body } = notificationText(notification);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: notification.user.phone.replace(/[^\d]/g, ""),
      type: "text",
      text: { body: body.slice(0, 1000) },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`WhatsApp provider failed with HTTP ${response.status}`);
}

async function sendPush(notification: NotificationWithUser) {
  const projectId = process.env.FCM_PROJECT_ID;
  if (!projectId) throw new Error("FCM provider is not configured");
  const token = await getFcmAccessToken();
  const { title, body } = notificationText(notification);
  for (const subscription of notification.user.pushSubscriptions) {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: { token: subscription.token, notification: { title, body }, data: { notificationId: notification.id } },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) {
      await prisma.pushSubscription.deleteMany({ where: { userId: notification.user.id, token: subscription.token } });
      continue;
    }
    if (!response.ok) throw new Error(`FCM delivery failed with HTTP ${response.status}`);
  }
}

export async function deliverNotification(notificationId: string, finalAttempt: boolean) {
  const notification = await prisma.notification.findUnique({
    where: { id: notificationId },
    include: { user: { select: { id: true, email: true, phone: true, name: true, pushSubscriptions: { select: { token: true } } } } },
  });
  if (!notification || notification.status !== "QUEUED") return;
  const full = notification as NotificationWithUser;
  await prisma.notification.update({
    where: { id: notification.id },
    data: { attempts: { increment: 1 } },
  });
  try {
    if (notification.channel === "PUSH") await sendPush(full);
    if (notification.channel === "EMAIL") await sendEmail(full);
    if (notification.channel === "SMS") await sendSms(full);
    if (notification.channel === "WHATSAPP") await sendWhatsApp(full);
    await prisma.notification.update({
      where: { id: notification.id },
      data: { status: "SENT", sentAt: new Date(), failureReason: null },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Notification provider failed";
    await prisma.notification.update({
      where: { id: notification.id },
      data: { status: finalAttempt ? "FAILED" : "QUEUED", failureReason: reason.slice(0, 500) },
    });
    throw error;
  }
}
