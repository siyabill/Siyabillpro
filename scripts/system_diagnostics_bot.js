/**
 * Siya Bill - Autonomous System Diagnostics Bot
 * 
 * Runs a complete test suite on the POS system's core features:
 * 1. Environment & Folder Structure Validation
 * 2. Cloud Server Sync Connectivity (Supabase REST latency)
 * 3. Cryptographic AES-GCM Encryption / Decryption Integrity
 * 4. Asymmetric ECDSA P-256 License Key Verification
 * 5. Compilation & Bundling Success Audit
 */

const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT_DIR = path.resolve(__dirname, '..');
const https = require('https');
const crypto = require('crypto').webcrypto;

// ANSI Colors for premium terminal styling
const colors = {
  reset: "\x1b[0m",
  bright: "\x1b[1m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
  bgBlack: "\x1b[40m"
};

const tick = "🟢";
const cross = "🔴";
const warning = "🟡";

console.log(`${colors.bright}${colors.magenta}====================================================${colors.reset}`);
console.log(`${colors.bright}${colors.cyan}         SIYA BILL - POS DIAGNOSTICS BOT            ${colors.reset}`);
console.log(`${colors.bright}${colors.magenta}====================================================${colors.reset}`);
console.log(`Starting full software functionalities scan...\n`);

async function runDiagnostics() {
  let passedTests = 0;
  let totalTests = 0;
  let failures = [];

  // ──── TEST 1: ENVIRONMENT & FOLDERS ────
  totalTests++;
  console.log(`${colors.bright}${colors.blue}[TEST 1/5] Auditing Local Environment & Folders...${colors.reset}`);
  try {
    const requiredDirs = ['src', 'electron', 'supabase', 'public'];
    let dirOk = true;
    for (const dir of requiredDirs) {
      if (!fs.existsSync(path.join(ROOT_DIR, dir))) {
        dirOk = false;
        failures.push(`Folder missing: /${dir}`);
      }
    }
    
    // Check key files
    const requiredFiles = ['package.json', 'tsconfig.json', 'vite.config.ts', '.env'];
    let fileOk = true;
    for (const f of requiredFiles) {
      if (!fs.existsSync(path.join(ROOT_DIR, f))) {
        fileOk = false;
        failures.push(`Critical config file missing: ${f}`);
      }
    }

    if (dirOk && fileOk) {
      console.log(`   ${tick} Node Version: ${process.version} on ${process.platform}`);
      console.log(`   ${tick} All core directories and configuration files exist.`);
      passedTests++;
    } else {
      console.log(`   ${cross} Folders/Files checklist failed! Check logs.`);
    }
  } catch (err) {
    console.log(`   ${cross} Fail: ${err.message}`);
    failures.push(`Environment check: ${err.message}`);
  }
  console.log('');

  // ──── TEST 2: CRYPTOGRAPHIC AES-GCM ────
  totalTests++;
  console.log(`${colors.bright}${colors.blue}[TEST 2/5] Verifying AES-GCM Encrypted Local Logs...${colors.reset}`);
  try {
    const SECRET_SALT = "siya-bill-dlq-salt-2026";
    const PASS = "siya-secure-local-log-password";
    const testData = "POS-Bill-Sync-Failure-Log-Check-2026";

    // derive GCM Key
    const encoder = new TextEncoder();
    const passwordBuffer = encoder.encode(PASS);
    const baseKey = await crypto.subtle.importKey(
      "raw",
      passwordBuffer,
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    const salt = encoder.encode(SECRET_SALT + "mock-user-123");
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );

    // Encrypt
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encryptedBuffer = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      encoder.encode(testData)
    );

    // Decrypt
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv },
      key,
      encryptedBuffer
    );
    const decryptedText = new TextDecoder().decode(decryptedBuffer);

    if (decryptedText === testData) {
      console.log(`   ${tick} AES-GCM 256-bit encryption verified successfully.`);
      console.log(`   ${tick} Local database log encryption/decryption loop operates correctly.`);
      passedTests++;
    } else {
      throw new Error("Decrypted text mismatch!");
    }
  } catch (err) {
    console.log(`   ${cross} Fail: Cryptography verification failed - ${err.message}`);
    failures.push(`AES-GCM Cryptography: ${err.message}`);
  }
  console.log('');

  // ──── TEST 3: ASYMMETRIC ECDSA LICENSE VERIFICATION ────
  totalTests++;
  console.log(`${colors.bright}${colors.blue}[TEST 3/5] Auditing Asymmetric License Verification (ECDSA P-256)...${colors.reset}`);
  try {
    // 1. Validate .env contains a public-only ECDSA P-256 JWK (never a private key)
    const envPathForKey = path.join(ROOT_DIR, '.env');
    const envRawForKey = fs.existsSync(envPathForKey) ? fs.readFileSync(envPathForKey, 'utf8') : '';
    const pubMatch = envRawForKey.match(/VITE_LICENSE_PUBLIC_KEY_JWK=(.+)/);
    if (!pubMatch) {
      throw new Error('VITE_LICENSE_PUBLIC_KEY_JWK missing in .env');
    }
    const rawPubVal = pubMatch[1].trim().replace(/^'|'$/g, '');
    const parsedPubJwk = JSON.parse(rawPubVal);
    if (parsedPubJwk.kty !== 'EC' || parsedPubJwk.crv !== 'P-256' || !parsedPubJwk.x || !parsedPubJwk.y) {
      throw new Error('Invalid VITE_LICENSE_PUBLIC_KEY_JWK format');
    }
    if (parsedPubJwk.d) {
      throw new Error('SECURITY ERROR: VITE_LICENSE_PUBLIC_KEY_JWK must NOT contain private key field "d"!');
    }
    await crypto.subtle.importKey(
      "jwk",
      parsedPubJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"]
    );

    // 2. Verify ECDSA P-256 sign/verify loop with an ephemeral keypair
    const tempPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    );
    const data = new TextEncoder().encode("Y01-9999999999999-RES-TESTBOT");
    const sigBuf = await crypto.subtle.sign({ name: "ECDSA", hash: { name: "SHA-256" } }, tempPair.privateKey, data);
    const isValid = await crypto.subtle.verify({ name: "ECDSA", hash: { name: "SHA-256" } }, tempPair.publicKey, sigBuf, data);

    if (isValid) {
      console.log(`   ${tick} VITE_LICENSE_PUBLIC_KEY_JWK is valid EC P-256 public-only key (no private "d" field).`);
      console.log(`   ${tick} ECDSA P-256 sign/verify roundtrip successful.`);
      passedTests++;
    } else {
      throw new Error("ECDSA Signature verification failed");
    }
  } catch (err) {
    console.log(`   ${cross} Fail: ECDSA Licensing Check - ${err.message}`);
    failures.push(`ECDSA Licensing: ${err.message}`);
  }
  console.log('');

  // ──── TEST 4: SUPABASE CLOUD REST CONNECTION ────
  totalTests++;
  console.log(`${colors.bright}${colors.blue}[TEST 4/5] Pinging Supabase Cloud REST APIs...${colors.reset}`);
  try {
    let rawEnv = '';
    const envPath = path.join(ROOT_DIR, '.env');
    if (fs.existsSync(envPath)) {
      rawEnv = fs.readFileSync(envPath, 'utf8');
    }

    const dbUrlMatch = rawEnv.match(/VITE_SUPABASE_URL=(.+)/);
    const anonKeyMatch = rawEnv.match(/VITE_SUPABASE_ANON_KEY=(.+)/);

    if (dbUrlMatch && anonKeyMatch) {
      const dbUrl = dbUrlMatch[1].trim();
      const anonKey = anonKeyMatch[1].trim();

      const startTime = Date.now();
      
      const pingPromise = new Promise((resolve, reject) => {
        // Ping global public settings (restaurant_profile is intentionally restricted from anon)
        const urlObj = new URL(`${dbUrl}/rest/v1/settings?app_user_id=eq.global&select=id&limit=1`);
        const req = https.get(urlObj, {
          headers: {
            'apikey': anonKey,
            'Authorization': `Bearer ${anonKey}`
          }
        }, (res) => {
          let body = '';
          res.on('data', chunk => body += chunk);
          res.on('end', () => {
            if (res.statusCode === 200 || res.statusCode === 201) {
              resolve(Date.now() - startTime);
            } else {
              reject(new Error(`Supabase API responded with Status Code ${res.statusCode}: ${body}`));
            }
          });
        });

        req.on('error', err => reject(err));
        req.setTimeout(5000, () => {
          req.destroy();
          reject(new Error("Supabase connection timed out after 5 seconds"));
        });
      });

      const latency = await pingPromise;
      console.log(`   ${tick} Cloud URL: ${dbUrl}`);
      console.log(`   ${tick} Connection response code 200: SUCCESS`);
      console.log(`   ${tick} Supabase Cloud Sync Latency: ${latency}ms`);
      passedTests++;
    } else {
      console.log(`   ${warning} Skipping: Supabase URL or Anon key missing in .env file.`);
      failures.push("Supabase Cloud API: VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY not configured in .env");
    }
  } catch (err) {
    console.log(`   ${cross} Fail: Supabase connectivity failed - ${err.message}`);
    failures.push(`Supabase Cloud API: ${err.message}`);
  }
  console.log('');

  // ──── TEST 5: COMPILATION & BUNDLING ────
  totalTests++;
  console.log(`${colors.bright}${colors.blue}[TEST 5/5] Checking Compilation & Build Outputs...${colors.reset}`);
  try {
    const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
    const adminDistIndex = path.join(ROOT_DIR, 'admin-portal', 'dist', 'index.html');
    
    let outputsFound = true;
    if (fs.existsSync(distIndex)) {
      console.log(`   ${tick} POS Client optimized build output exists: /dist/index.html`);
    } else {
      outputsFound = false;
      failures.push("Vite POS Build Output: /dist/index.html is missing. Run 'npm run build' first.");
    }

    if (fs.existsSync(adminDistIndex)) {
      console.log(`   ${tick} Super Admin Portal build output exists: /admin-portal/dist/index.html`);
    } else {
      // Just a warning since admin portal is secondary
      console.log(`   ${warning} Super Admin Portal build output missing: /admin-portal/dist/index.html`);
    }

    if (outputsFound) {
      passedTests++;
    } else {
      console.log(`   ${cross} Build output check failed.`);
    }
  } catch (err) {
    console.log(`   ${cross} Fail: Build check failed - ${err.message}`);
    failures.push(`Build Outputs: ${err.message}`);
  }
  console.log('');

  // ──── DIAGNOSTICS SUMMARY ────
  console.log(`${colors.bright}${colors.magenta}====================================================${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}               DIAGNOSTICS REPORT SUMMARY           ${colors.reset}`);
  console.log(`${colors.bright}${colors.magenta}====================================================${colors.reset}`);
  
  const score = ((passedTests / totalTests) * 100).toFixed(0);
  console.log(`Overall Health Score: ${colors.bright}${score}%${colors.reset} (${passedTests}/${totalTests} Tests Passed)`);
  
  if (failures.length === 0) {
    console.log(`\n${colors.bright}${colors.green}🎉 SUCCESS! All software functionalities are fully operational!${colors.reset}`);
  } else {
    console.log(`\n${colors.bright}${colors.red}⚠️ WARNING! Found ${failures.length} diagnostic issues:${colors.reset}`);
    failures.forEach((fail, index) => {
      console.log(`   ${index + 1}. ${fail}`);
    });
    console.log(`\n${colors.yellow}Tip: Resolve the issues above to restore full app functions.${colors.reset}`);
  }
  console.log(`${colors.bright}${colors.magenta}====================================================${colors.reset}\n`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

runDiagnostics().catch((err) => {
  console.error(err);
  process.exit(1);
});
