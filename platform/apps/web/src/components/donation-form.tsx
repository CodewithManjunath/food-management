"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, jsonBody } from "@/lib/api";

export function DonationForm({ kind = "DONATION" }: { kind?: "DONATION" | "REQUEST" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget);
      const coords = String(form.get("location") || "").split(",").map(Number);
      const photoFiles = kind === "DONATION"
        ? form.getAll("photos").filter((value): value is File => value instanceof File && value.size > 0)
        : [];
      if (photoFiles.length > 3) throw new Error("Choose no more than 3 photos");
      const photoKeys: string[] = [];
      for (const file of photoFiles) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
          throw new Error("Photos must be JPEG, PNG, or WebP and 5 MB or smaller");
        }
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
        const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
        const signed = await api<{
          key: string;
          url: string;
          headers: Record<string, string>;
        }>("/uploads/sign", {
          method: "POST",
          body: jsonBody({ scope: "photos", mimeType: file.type, sha256, sizeBytes: file.size }),
        });
        const upload = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: file });
        if (!upload.ok) throw new Error(`Photo upload failed (${upload.status})`);
        photoKeys.push(signed.key);
      }
      await api("/posts", {
        method: "POST",
        body: jsonBody({
          kind,
          title: form.get("title"),
          foodType: form.get("foodType"),
          quantity: Number(form.get("quantity")),
          quantityUnit: form.get("quantityUnit"),
          diet: form.get("diet"),
          packaging: form.get("packaging"),
          preparedAt: form.get("preparedAt") ? new Date(String(form.get("preparedAt"))).toISOString() : undefined,
          consumeBy: new Date(String(form.get("consumeBy"))).toISOString(),
          latitude: coords[0],
          longitude: coords[1],
          pickupAddress: form.get("pickupAddress"),
          description: form.get("description"),
          photoKeys,
        }),
      });
      router.push("/dashboard");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not publish");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel form-stack" onSubmit={submit}>
      <div className="eyebrow">{kind === "DONATION" ? "Share surplus" : "Request support"}</div>
      <h2>{kind === "DONATION" ? "Post food to rescue" : "Tell the community what you need"}</h2>
      <label>{kind === "DONATION" ? "Food / meal title" : "Request title"}<input name="title" required minLength={3} maxLength={160} placeholder="e.g. Fresh vegetable meals" /></label>
      {kind === "DONATION" && <label>Food photos (up to 3, 5 MB each)<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple /></label>}
      <label>Food category<input name="foodType" required maxLength={120} placeholder="Meals, vegetables, bakery…" /></label>
      <div className="form-grid">
        <label>Quantity<input name="quantity" type="number" min="0.1" max="100000" step="0.1" required /></label>
        <label>Unit<select name="quantityUnit"><option>kg</option><option>meals</option><option>portions</option></select></label>
      </div>
      <div className="form-grid">
        <label>Dietary type<select name="diet"><option value="UNKNOWN">Not specified</option><option value="VEGETARIAN">Vegetarian</option><option value="NON_VEGETARIAN">Non-vegetarian</option><option value="VEGAN">Vegan</option></select></label>
        <label>Packaging<select name="packaging"><option value="FOOD_GRADE">Food-grade</option><option value="SEALED">Sealed</option><option value="REUSABLE">Reusable</option><option value="LOOSE">Loose</option><option value="OTHER">Other</option></select></label>
      </div>
      <label>Prepared at<input name="preparedAt" type="datetime-local" /></label>
      <label>Consume by<input name="consumeBy" type="datetime-local" required /></label>
      <label>Pickup location (latitude, longitude)<input name="location" required pattern="-?\\d+(\\.\\d+)?,-?\\d+(\\.\\d+)?" placeholder="12.9716,77.5946" /></label>
      <label>Pickup address<input name="pickupAddress" maxLength={500} /></label>
      <label>Notes<textarea name="description" rows={3} maxLength={2000} placeholder="Allergens, storage, or pickup instructions" /></label>
      {error && <p className="error-box" role="alert">{error}</p>}
      <button className="button" disabled={busy}>{busy ? "Saving…" : kind === "DONATION" ? "Publish donation" : "Publish request"}</button>
      <p className="muted text-small">Please share safe, accurately described food. Consume-by time is required.</p>
    </form>
  );
}
