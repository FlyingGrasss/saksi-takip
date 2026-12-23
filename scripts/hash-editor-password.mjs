// Kullanım: node scripts/hash-editor-password.mjs
// Parola gizli istemden (veya stdin'den) okunur; stdout'a yalnızca hash yazılır.
// TypeScript modülünü doğrudan yüklediği için Node 22.18+ gerekir.
import { text } from "node:stream/consumers";
import {
  hashPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../src/lib/editor/password.ts";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function promptHidden(label) {
  const { stdin, stderr } = process;
  stderr.write(label);
  stdin.setEncoding("utf8");
  stdin.setRawMode(true);
  stdin.resume();

  return new Promise((resolve) => {
    let value = "";

    const finish = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write("\n");
    };

    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          finish();
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          finish();
          process.exit(130);
        }
        if (char === "\b" || char === "\u007f") {
          value = [...value].slice(0, -1).join("");
        } else if (char >= " ") {
          value += char;
        }
      }
    };

    stdin.on("data", onData);
  });
}

if (process.argv.length > 2) {
  fail("Parolayı komut satırına yazmayın; komut geçmişinde kalır.");
}

let password;
if (process.stdin.isTTY) {
  password = await promptHidden("Yeni düzenleme parolası: ");
  if (password !== (await promptHidden("Parola (tekrar): "))) {
    fail("Parolalar eşleşmiyor.");
  }
} else {
  password = (await text(process.stdin)).replace(/\r?\n$/, "");
}

if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
  fail(`Parola ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} karakter olmalı.`);
}

process.stdout.write(`${await hashPassword(password)}\n`);
