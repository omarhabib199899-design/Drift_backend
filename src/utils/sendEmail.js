const nodemailer = require("nodemailer");
const { MailtrapTransport } = require("mailtrap");

const sendEmail = async ({ to, subject, html }) => {
  const transporter = nodemailer.createTransport(
    MailtrapTransport({
      token: process.env.MAILTRAP_TOKEN,
    }),
  );

  await transporter.sendMail({
    from: {
      address: process.env.FROM_EMAIL || "hello@demomailtrap.com",
      name: process.env.FROM_NAME || "Resort Booking",
    },
    to: [to],
    subject,
    html,
  });
};

module.exports = sendEmail;
