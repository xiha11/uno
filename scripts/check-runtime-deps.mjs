// 零运行时依赖约定检查：shared 与 client-core 不得有任何第三方依赖。
// 运行时依赖只允许「依赖只能向下」表里的 workspace 包，devDependencies 必须为空。
// 用法：node scripts/check-runtime-deps.mjs [含 package.json 的目录…]（参数只用于拿夹具自测）
// 不带参数时检查 packages/shared 和 packages/client-core。
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

// 运行时依赖的字段：每一项都必须是 workspace: 协议，且只能指向下表允许的包
const RUNTIME_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
];

// 依赖只能向下：shared 不依赖任何包，client-core 只依赖 shared
const ALLOWED_WORKSPACE_DEPS = {
  "@uno/shared": [],
  "@uno/client-core": ["@uno/shared"],
};

const DEFAULT_TARGETS = ["shared", "client-core"].map((name) =>
  path.join(import.meta.dirname, "..", "packages", name),
);

function checkPackage(dir) {
  const manifestPath = path.join(dir, "package.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return { name: dir, violations: [`无法读取或解析 ${manifestPath}`] };
  }

  const name = typeof manifest.name === "string" ? manifest.name : dir;
  const allowed = ALLOWED_WORKSPACE_DEPS[name];
  if (allowed === undefined) {
    return { name, violations: ["没有对应的依赖规则"] };
  }

  const violations = [];
  for (const field of RUNTIME_FIELDS) {
    const deps = manifest[field];
    if (deps === null || typeof deps !== "object") {
      continue;
    }
    for (const [dep, version] of Object.entries(deps)) {
      if (typeof version !== "string" || !version.startsWith("workspace:")) {
        violations.push(`${field} → ${dep}@${version}（不是 workspace: 协议）`);
      } else if (!allowed.includes(dep)) {
        violations.push(
          `${field} → ${dep}（依赖只能向下，这个包不允许依赖它）`,
        );
      }
    }
  }

  // 这两个包的 exports 直接指向源码，开发依赖在运行时同样 import 得到，所以必须为空
  for (const dep of Object.keys(manifest.devDependencies ?? {})) {
    violations.push(`devDependencies → ${dep}（这个包不允许有开发依赖）`);
  }

  return { name, violations };
}

const targetDirs = process.argv.slice(2);
const targets = targetDirs.length > 0 ? targetDirs : DEFAULT_TARGETS;

const failures = [];
for (const dir of targets) {
  const { name, violations } = checkPackage(dir);
  for (const violation of violations) {
    failures.push(`${name}：${violation}`);
  }
}

if (failures.length > 0) {
  console.error("发现违反零运行时依赖约定的依赖：");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error(`共 ${failures.length} 处，检查未通过`);
  process.exit(1);
}

console.log(`零运行时依赖检查通过（${targets.length} 个包）`);
