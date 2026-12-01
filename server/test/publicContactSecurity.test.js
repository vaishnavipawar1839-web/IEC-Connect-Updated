import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import nodemailer from "nodemailer";
import ContactQuery from "../models/ContactQuery.js";
import publicRoutes from "../routes/publicRoutes.js";

const startPublicServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/public", publicRoutes);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve())
  ));
  return `http://127.0.0.1:${server.address().port}/public/contact`;
};

test("contact messages use the configured sender and validated reply-to address", async (t) => {
  const previousCreateTransport = nodemailer.createTransport;
  const previousSave = ContactQuery.prototype.save;
  const previousEmail = process.env.EMAIL_USER;
  let saved;
  let sentMessage;
  process.env.EMAIL_USER = "support@example.org";
  ContactQuery.prototype.save = async function saveContact() {
    saved = this;
  };
  nodemailer.createTransport = () => ({
    sendMail: async (message) => { sentMessage = message; },
  });
  t.after(() => {
    nodemailer.createTransport = previousCreateTransport;
    ContactQuery.prototype.save = previousSave;
    if (previousEmail === undefined) delete process.env.EMAIL_USER;
    else process.env.EMAIL_USER = previousEmail;
  });

  const url = await startPublicServer(t);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Researcher One",
      email: "researcher@example.org",
      message: "Please contact me.",
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(saved.email, "researcher@example.org");
  assert.equal(sentMessage.from, "IEC Connect <support@example.org>");
  assert.deepEqual(sentMessage.replyTo, {
    name: "Researcher One",
    address: "researcher@example.org",
  });
  assert.equal(sentMessage.to, "support@example.org");
});

test("contact submissions reject invalid or header-injected addresses without sending mail", async (t) => {
  const previousCreateTransport = nodemailer.createTransport;
  let sends = 0;
  nodemailer.createTransport = () => ({
    sendMail: async () => { sends += 1; },
  });
  t.after(() => { nodemailer.createTransport = previousCreateTransport; });

  const url = await startPublicServer(t);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Researcher\r\nBcc: attacker@example.test",
      email: "not-an-email",
      message: "Contact",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(sends, 0);
});
