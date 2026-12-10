import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";

const REFERENCE_IMAGE_TYPES = new Set(["education", "service"]);

async function getFunctionErrorMessage(error) {
  try {
    const response = error?.context?.clone?.();
    if (response) {
      const body = await response.json();
      if (body?.error) return body.error;
    }
  } catch {
    // Keep the original Functions error when the response isn't JSON.
  }
  return error?.message || "Unable to import image.";
}

export function useImportReferenceImage() {
  const mutation = useMutation({
    mutationFn: async ({ entityType, entityId, sourceUrl }) => {
      if (!REFERENCE_IMAGE_TYPES.has(entityType)) {
        throw new Error("Unsupported reference image type.");
      }
      if (!entityId) throw new Error("Select a record first.");
      const url = String(sourceUrl || "").trim();
      if (!url) throw new Error("Image URL is required.");

      const { data, error } = await supabase.functions.invoke("import-reference-image", {
        body: { entityType, entityId, sourceUrl: url },
      });

      if (error) throw new Error(await getFunctionErrorMessage(error));
      if (!data?.imageUrl) throw new Error(data?.error || "Unable to import image.");
      return data;
    },
  });

  return {
    importReferenceImage: mutation.mutateAsync,
    isImportingReferenceImage: mutation.isPending,
  };
}
