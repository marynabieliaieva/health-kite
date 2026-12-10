#!/usr/bin/env node
// Sets or removes the password of one patient's pages in data/patients.json.
// Usage: npm run password -- 1111            (asks for the password twice, input is hidden)
//        npm run password -- 1111 --remove
//        [--patients data/patients.json]
import { readFileSync, writeFileSync } from "node:fs";
import { hashPassword } from "./password.js";
import { askHidden } from "./prompt.js";

const args = process.argv.slice(2);
const number = args.find((a) => /^\d{1,10}$/.test(a));
const file = args.includes("--patients") ? args[args.indexOf("--patients") + 1] : "data/patients.json";
if (!number) {
  console.error("Использование: npm run password -- <номер пациента> [--remove]");
  process.exit(2);
}
const list = JSON.parse(readFileSync(file, "utf8")) as { number: string; password?: string }[];
const entry = list.find((p) => String(p.number) === number);
if (!entry) {
  console.error(`Пациента № ${number} нет в ${file}`);
  process.exit(2);
}


if (args.includes("--remove")) {
  delete entry.password;
  writeFileSync(file, JSON.stringify(list, null, 2) + "\n");
  console.log(`Пароль пациента № ${number} снят.`);
} else {
  const a = await askHidden(`Новый пароль для № ${number}: `);
  const b = await askHidden("Ещё раз: ");
  if (a !== b) {
    console.error("Пароли не совпали, ничего не изменено.");
    process.exit(1);
  }
  entry.password = hashPassword(a);
  writeFileSync(file, JSON.stringify(list, null, 2) + "\n");
  console.log(`Пароль для № ${number} сохранён (в ${file} записан только его хэш). Перезапустите npm run app.`);
}
