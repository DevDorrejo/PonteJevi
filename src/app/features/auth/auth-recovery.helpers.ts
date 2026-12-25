// Pure helpers for password recovery validation and error mapping.

export function validateRecoveryPassword(password: string, confirm: string): string | null {
  if (!password || password.length < 8) {
    return 'La nueva contraseña debe tener al menos 8 caracteres.';
  }
  if (password !== confirm) {
    return 'Las contraseñas no coinciden.';
  }
  return null;
}

export function hasRecoveryParams(search: string, hash: string): boolean {
  const combined = `${search ?? ''}&${hash ?? ''}`;
  return /(?:^|[?&#])(?:code|access_token|token_hash)=|(?:^|[?&#])type=recovery(?:&|$)/i.test(
    combined
  );
}

export function mapRecoveryErrorMessage(raw: string): string {
  const text = (raw ?? '').toLowerCase();
  if (text.includes('same_password') || text.includes('different from the old password')) {
    return 'Elige una contraseña distinta a la anterior.';
  }
  if (text.includes('weak_password') || text.includes('password should be at least')) {
    return 'La contraseña es muy débil. Usa al menos 8 caracteres.';
  }
  if (text.includes('expired') || text.includes('invalid') || text.includes('otp')) {
    return 'El enlace de recuperación expiró o ya fue utilizado. Solicita uno nuevo.';
  }
  return raw?.trim() || 'No se pudo actualizar la contraseña.';
}
