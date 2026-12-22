// Editor/TypeScript ambient declarations for Supabase Edge Functions (Deno runtime).
// Ignored at runtime by Deno; used only by VS Code / tsc for zero false-positive errors.

declare namespace Deno {
  export namespace env {
    function get(key: string): string | undefined;
  }
  export function serve(handler: (req: Request) => Response | Promise<Response>): void;
}

declare module 'npm:@supabase/supabase-js@2.105.4' {
  export * from '@supabase/supabase-js';
}
