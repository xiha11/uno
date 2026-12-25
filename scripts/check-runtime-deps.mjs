// 零运行时依赖约定检查：shared 与 client-core 的运行时依赖只允许 workspace 包。
// 用法：node scripts/check-runtime-deps.mjs [含 package.json 的目录…]
// 不带参数时检查 packages/shared 和 packages/client-core。
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

// 版本说明必须以 workspace: 开头的字段
const FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];

const DEFAULT_TARGETS = ["shared", "client-core"].map((name) =>
  path.join(import.meta.dirname, "..", "packages", name),
);

function checkPackage(dir) {
  const manifestPath = path.join(dir, "package.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return {
      name: dir,
      violations: [`无法读取或解析 ${manifestPath}`],
    };
  }

  const violations = [];
  for (const field of FIELDS) {
    const deps = manifest[field];
    if (deps === undefined || typeof deps !== "object") {
      continue;
    }
    for (const [dep, version] of Object.entries(deps)) {
      if (typeof version !== "string" || !version.startsWith("workspace:")) {
        violations.push({ field, dep, version });
      }
    }
  }
  return { name: manifest.name ?? dir, violations };
}

const targetDirs = process.argv.slice(2);
const targets = targetDirs.length > 0 ? targetDirs : DEFAULT_TARGETS;

const failures = [];
for (const dir of targets) {
  const { name, violations } = checkPackage(dir);
  for (const violation of violations) {
    failures.push({ name, violation });
  }
}

if (failures.length > 0) {
  console.error(
    "发现违反零运行时依赖约定的依赖（包名 / 字段 / 依赖 / 版本）：",
  );
  for (const { name, violation } of failures) {
    if (typeof violation === "string") {
      console.error(`- ${name}：${violation}`);
    } else {
      console.error(
        `- ${name}：${violation.field} → ${violation.dep}@${violation.version}（不是 workspace: 协议）`,
      );
    }
  }
  console.error(`共 ${failures.length} 处，检查未通过`);
  process.exit(1);
}

console.log(
  `零运行时依赖检查通过（${targets.length} 个包，均为 workspace: 依赖或无依赖）`,
);
