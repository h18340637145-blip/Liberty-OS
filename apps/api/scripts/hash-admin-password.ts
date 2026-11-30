import { hashAdminPassword } from '../src/utils/crypto';

const password = process.argv[2];
if (!password || password.length < 8) {
  console.error('用法: pnpm --filter @liberty/api admin:hash-password "<至少8位密码>"');
  process.exit(1);
}

const hashed = hashAdminPassword(password);
console.log('请将以下哈希值填入 .env 的 ADMIN_PASSWORD_HASH：');
console.log(`ADMIN_PASSWORD_HASH=${hashed}`);
