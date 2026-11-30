import nodemailer from "nodemailer";
import { getRootAdminEmails, getSmtpConfig } from "@/lib/env";

/** An operational alert for Root admins. Never put customer contact details or bank numbers in it. */
export interface RootAlert {
  subject: string;
  lines: string[];
}

export type RootAlertSender = (alert: RootAlert) => Promise<void>;

/** Emails every Root admin. Best-effort: a failed email never blocks the caller. */
export const sendRootAlertEmail: RootAlertSender = async (alert) => {
  const recipients = Array.from(getRootAdminEmails());
  if (recipients.length === 0) return;
  try {
    const smtp = getSmtpConfig();
    const transporter = nodemailer.createTransport(smtp.url);
    await transporter.sendMail({
      from: smtp.from,
      to: recipients.join(", "),
      subject: `[Gumdrup] ${alert.subject}`,
      text: alert.lines.join("\n"),
    });
  } catch {
    // Logged by the caller; an alert must never break payment handling.
  }
};
