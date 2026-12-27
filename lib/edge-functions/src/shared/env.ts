/** Edge Functions run on Deno; these are the variables Supabase provides automatically. */
declare const Deno: { env: { get(name: string): string | undefined } };

export function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export function optionalEnv(name: string): string | undefined {
  return Deno.env.get(name) || undefined;
}
