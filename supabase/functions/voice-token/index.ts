import { serviceClient } from "../_shared/auth.ts";
import { handleVoiceToken } from "./handler.ts";

if (import.meta.main) {
  Deno.serve((request) =>
    handleVoiceToken(request, { createClient: serviceClient })
  );
}
