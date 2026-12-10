import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase/client";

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

export function useImportGovernanceOrganizationImage() {
  const mutation = useMutation({
    mutationFn: async ({ organizationId, sourceUrl }) => {
      const url = String(sourceUrl || "").trim();
      if (!organizationId) throw new Error("Organization is required.");
      if (!url) throw new Error("Image URL is required.");

      // v2 accepts public HTTPS image hosts such as LinkedIn's media CDN.
      const { data, error } = await supabase.functions.invoke(
        "import-governance-organization-image-v2",
        { body: { organizationId, sourceUrl: url } },
      );

      if (error) throw new Error(await getFunctionErrorMessage(error));
      if (!data?.imageUrl) {
        throw new Error(data?.error || "Unable to import image.");
      }
      return data;
    },
  });

  return {
    importOrganizationImage: mutation.mutateAsync,
    isImportingOrganizationImage: mutation.isPending,
  };
}
