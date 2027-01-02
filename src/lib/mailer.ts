import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

let transporter: Transporter | undefined;

/** الإرسال عبر SMTP الشركة (أو Mailpit في التطوير) */
export function getTransporter(): Transporter {
  transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST || "localhost",
    port: Number(process.env.SMTP_PORT || 1025),
    // خادم لا يرد لا يحجز من يرسل دقيقتين لكل رسالة
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? "" } : undefined,
  });
  return transporter;
}

export function mailFrom() {
  return process.env.SMTP_FROM || "Recruitment <no-reply@example.com>";
}
