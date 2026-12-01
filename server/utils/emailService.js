import nodemailer from "nodemailer";

export const createEmailService = ({
  env = process.env,
  createTransport = nodemailer.createTransport,
} = {}) => {
  let transporter;

  const getTransporter = () => {
    if (!env.EMAIL_USER || !env.EMAIL_PASS) {
      const error = new Error("Email delivery is not configured");
      error.code = "EMAIL_NOT_CONFIGURED";
      throw error;
    }

    if (!transporter) {
      transporter = createTransport({
        service: "gmail",
        auth: {
          user: env.EMAIL_USER,
          pass: env.EMAIL_PASS,
        },
        secure: false,
        port: 587,
      });
    }
    return transporter;
  };

  const sendPasswordResetEmail = async ({ to, resetUrl }) => {
    const mailer = getTransporter();
    return mailer.sendMail({
      from: `IEC Connect <${env.EMAIL_USER}>`,
      to,
      subject: "Password Reset Request",
      text: `Use this link to reset your IEC Connect password. It expires in 15 minutes:\n${resetUrl}`,
      html: `<p>You requested a password reset for your IEC Connect account.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 15 minutes.</p>`,
    });
  };

  const sendWorkflowEmail = async ({ to, subject, message, proposalId }) => {
    if (!to || !env.EMAIL_USER || !env.EMAIL_PASS) return false;

    const appUrl = env.APP_URL || env.ALLOWED_ORIGIN || "http://localhost:5173";
    const proposalUrl = `${appUrl.replace(/\/$/, "")}/proposals/${proposalId}`;

    try {
      await getTransporter().sendMail({
        from: `IEC Connect <${env.EMAIL_USER}>`,
        to,
        subject,
        text: `${message}\n\nView proposal: ${proposalUrl}`,
        html: `<p>${message.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p><p><a href="${proposalUrl}">View proposal</a></p>`,
      });
      return true;
    } catch (error) {
      console.error("Workflow email delivery failed:", error.code || "unknown");
      return false;
    }
  };

  return { sendPasswordResetEmail, sendWorkflowEmail };
};

export const emailService = createEmailService();

export const sendPasswordResetEmail = (...args) =>
  emailService.sendPasswordResetEmail(...args);
export const sendWorkflowEmail = (...args) => emailService.sendWorkflowEmail(...args);
