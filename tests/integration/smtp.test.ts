import { describe, it, expect } from "vitest";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { SmtpMailer, makeMailer, TestMailer } from "../../src/server/mail.js";

/** A small SMTP server on this machine that keeps what it receives. */
async function fakeSmtp() {
  const received: { from: string; to: string[]; data: string }[] = [];
  const server = net.createServer((sock) => {
    let buf = "";
    let inData = false;
    let mail = { from: "", to: [] as string[], data: "" };
    sock.write("220 fake ESMTP\r\n");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buf.indexOf("\r\n.\r\n");
          if (end < 0) return;
          mail.data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          received.push(mail);
          mail = { from: "", to: [], data: "" };
          sock.write("250 OK\r\n");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === "EHLO" || cmd === "HELO") sock.write("250 fake\r\n");
        else if (cmd === "MAIL") (mail.from = line), sock.write("250 OK\r\n");
        else if (cmd === "RCPT") mail.to.push(line), sock.write("250 OK\r\n");
        else if (cmd === "DATA") (inData = true), sock.write("354 go on\r\n");
        else if (cmd === "QUIT") sock.end("221 bye\r\n");
        else sock.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, received, close: () => server.close() };
}

describe("sending email through SMTP (section 4.1)", () => {
  it("sends each email through the server at SMTP_URL, from EMAIL_FROM", async () => {
    const smtp = await fakeSmtp();
    const mailer = makeMailer({ provider: "smtp", smtpUrl: "smtp://127.0.0.1:" + smtp.port, from: "Guandan <games@example.com>" });
    expect(mailer).toBeInstanceOf(SmtpMailer);
    await mailer.send({ to: "mei@example.com", subject: "Hello", text: "Your code: 123456" });
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0].from).toContain("games@example.com");
    expect(smtp.received[0].to[0]).toContain("mei@example.com");
    expect(smtp.received[0].data).toContain("123456");
    smtp.close();
  });

  it("needs SMTP_URL, and the test provider keeps emails in memory", async () => {
    expect(() => makeMailer({ provider: "smtp" })).toThrow(/SMTP_URL/);
    const test = makeMailer({ provider: "test" }) as TestMailer;
    await test.send({ to: "A@x.org", subject: "s", text: "t" });
    expect(await test.to("a@x.org")).toEqual([{ to: "A@x.org", subject: "s", text: "t" }]);
  });
});
