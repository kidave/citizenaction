import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { fetchGovernanceImage } from "../_shared/governance-image.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Authorization required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "Image import is not configured." }, 500);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: auth } },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  const token = auth.replace(/^Bearer\s+/i, "");
  const { data: authData, error: authError } = await userClient.auth.getUser(token);
  const userId = authData.user?.id;
  if (authError || !userId) return json({ error: "Invalid authentication" }, 401);

  const { data: adminCheck, error: adminError } = await adminClient
    .from("profile")
    .select("user_id")
    .eq("user_id", userId)
    .in("role", ["admin", "super_admin"])
    .maybeSingle();
  if (adminError) return json({ error: adminError.message }, 500);
  if (!adminCheck) return json({ error: "Administrator access required" }, 403);

  let payload: { entityType?: string; entityId?: string; sourceUrl?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const entityType = String(payload.entityType || "").trim();
  const entityId = String(payload.entityId || "").trim();
  const sourceUrl = String(payload.sourceUrl || "").trim();
  if (!["education", "service"].includes(entityType) || !entityId || !sourceUrl) {
    return json({ error: "A valid entityType, entityId and sourceUrl are required." }, 400);
  }

  const bucket = entityType;
  const table = entityType;
  const { data: entity, error: entityError } = await adminClient
    .from(table)
    .select("id,image_url")
    .eq("id", entityId)
    .maybeSingle();
  if (entityError) return json({ error: entityError.message }, 500);
  if (!entity) return json({ error: "Reference record not found." }, 404);

  let image: { bytes: Uint8Array; contentType: string; extension: string };
  try {
    image = await fetchGovernanceImage(sourceUrl);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unable to fetch image." }, 400);
  }

  const { bytes, contentType, extension } = image;
  const folder = entityType === "education" ? "institution" : "service";
  const storagePath = `${folder}/${entityId}.${extension}`;
  const { error: uploadError } = await adminClient.storage.from(bucket).upload(storagePath, bytes, {
    contentType,
    cacheControl: "3600",
    upsert: true,
  });
  if (uploadError) return json({ error: uploadError.message }, 500);

  const { data: publicUrlData } = adminClient.storage.from(bucket).getPublicUrl(storagePath);
  const publicUrl = publicUrlData?.publicUrl;
  if (!publicUrl) return json({ error: "Image uploaded but public URL was unavailable." }, 500);
  const imageUrl = `${publicUrl}?v=${Date.now()}`;

  const { error: updateError } = await adminClient
    .from(table)
    .update({ image_url: imageUrl })
    .eq("id", entityId);
  if (updateError) {
    const previousPathMarker = `/storage/v1/object/public/${bucket}/`;
    const previousPathIndex = String(entity.image_url || "").indexOf(previousPathMarker);
    const previousPath = previousPathIndex >= 0
      ? decodeURIComponent(String(entity.image_url).slice(previousPathIndex + previousPathMarker.length).split("?")[0])
      : null;
    if (previousPath !== storagePath) {
      await adminClient.storage.from(bucket).remove([storagePath]);
    }
    return json({ error: updateError.message }, 500);
  }

  const previousUrl = String(entity.image_url || "");
  const marker = `/storage/v1/object/public/${bucket}/`;
  const previousIndex = previousUrl.indexOf(marker);
  if (previousIndex >= 0) {
    const previousPath = decodeURIComponent(previousUrl.slice(previousIndex + marker.length).split("?")[0]);
    if (previousPath && previousPath !== storagePath) {
      const { error: removeError } = await adminClient.storage.from(bucket).remove([previousPath]);
      if (removeError) console.warn("Unable to remove previous reference image:", removeError.message);
    }
  }

  return json({ imageUrl, storagePath, contentType, entityType, entityId });
});
