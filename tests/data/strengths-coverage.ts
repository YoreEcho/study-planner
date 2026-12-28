const verified = new Set(['0802', '0808', '0810', '0811', '0812', '0814', '0816', '0839', '1401'])

export function hasVerifiedStrengths(code: string) {
  return verified.has(code)
}
