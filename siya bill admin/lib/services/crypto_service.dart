import 'dart:convert';
import 'package:cryptography/cryptography.dart';

class CryptoService {
  static final Ecdsa _algorithm = Ecdsa.p256(Sha256());

  /// Decodes base64url strings to bytes
  List<int> _decodeBase64Url(String input) {
    var normalized = base64.normalize(input.replaceAll('-', '+').replaceAll('_', '/'));
    return base64.decode(normalized);
  }

  /// Local private-key signing is disabled in client apps for security.
  /// Always sign license keys server-side via the Supabase Edge Function `sign-license`.
  Future<String> signLicenseLocally({
    required String planCode,
    required int expiry,
    required String restaurantCode,
  }) async {
    throw UnsupportedError(
      'Local private-key signing is disabled. Use the Supabase Edge Function "sign-license" with LICENSE_PRIVATE_KEY secret.',
    );
  }

  /// Verify a signature against the configured ECDSA P-256 public key (PUBLIC_KEY_JWK).
  Future<bool> verifySignature({
    required String planCode,
    required int expiry,
    required String restaurantCode,
    required String signatureHex,
  }) async {
    const pubJwkStr = String.fromEnvironment('LICENSE_PUBLIC_KEY_JWK', defaultValue: '');
    if (pubJwkStr.isEmpty) {
      return false;
    }
    try {
      final parsed = jsonDecode(pubJwkStr) as Map<String, dynamic>;
      final xBytes = _decodeBase64Url(parsed['x'] as String);
      final yBytes = _decodeBase64Url(parsed['y'] as String);

      final payload = "$planCode-$expiry-$restaurantCode";
      final payloadBytes = utf8.encode(payload);

      final publicKey = EcPublicKey(
        x: xBytes,
        y: yBytes,
        type: KeyPairType.p256,
      );

      final signatureBytes = List<int>.generate(
        signatureHex.length ~/ 2,
        (i) => int.parse(signatureHex.substring(i * 2, i * 2 + 2), radix: 16),
      );

      final signature = Signature(signatureBytes, publicKey: publicKey);
      return await _algorithm.verify(payloadBytes, signature: signature);
    } catch (e) {
      return false;
    }
  }
}
