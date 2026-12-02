import { useState, useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { UploadCloud, X, GripVertical, Loader2, ChevronLeft } from "lucide-react";
import Image from "next/image";
import { useDropzone } from "react-dropzone";
import { Reorder } from "framer-motion";
import { useAuth } from "@/contexts/AuthContext";
import { uploadListingImages } from "@/services/storageService";
import { useWizard } from "./ListingWizard";
import { rowAlignmentAfterSave } from "./listingRowPatch";
import { useToast } from '@/hooks/use-toast';
import { createOrUpdateListing, effectiveListingPayload } from '@/services/createListingService';
import { uploadOptimizedImage } from "@/services/storageService";
import { removeGuestImage, saveGuestImages } from "@/lib/buyauto/guestImageStore";

interface ImageItem {
  id: string;
  url: string;
}

export function Step4_Images() {
  const { data, updateData, nextStep, prevStep, getMaxPhotos, persistDraft, guestImageFiles, setGuestImageFiles } = useWizard();
  const images = data.images || [];
  const coverImageIndex = data.cover_image_index || 0;
  const { toast } = useToast();
  const { user, profile } = useAuth();
  const isGarage = profile?.role === "garage";
  const router = useRouter();
  const isEditingExistingListing = typeof router.query.edit === "string" && router.query.edit.length > 0;
  const maxPhotos = getMaxPhotos();
  const [isUpdating, setIsUpdating] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Initialize image items state
  const [imageItems, setImageItems] = useState<ImageItem[]>(() =>
    images.map((url: string, index: number) => ({ id: `${index}-${Date.now()}`, url }))
  );
  // The photos, the Titelbild and the limit as they stand now, for an upload
  // that ends after a change (a removal, a reorder, a new Titelbild, a restore).
  const latestRef = useRef({ images, coverImageIndex, maxPhotos });
  latestRef.current = { images, coverImageIndex, maxPhotos };
  // Photos picked and still uploading: they count towards the limit.
  const uploadingRef = useRef(0);
  const syncedItemsRef = useRef(0);

  // The list for these photos: items already shown keep their id.
  const itemsFor = useCallback((items: ImageItem[], urls: string[]): ImageItem[] => {
    if (items.length === urls.length && items.every((item, index) => item.url === urls[index])) return items;
    const shown = new Map(items.map((item) => [item.url, item]));
    return urls.map((url) => {
      const item = shown.get(url);
      shown.delete(url);
      return item ?? { id: `synced-${(syncedItemsRef.current += 1)}`, url };
    });
  }, []);

  // The photos can change while this step is open (a draft restored from
  // another device, the listing row read back on tab return). Show those, so
  // the next add, removal or reorder starts from them, not from the list the
  // step was opened with.
  const imagesKey = JSON.stringify(images);
  useEffect(() => {
    const urls = JSON.parse(imagesKey) as string[];
    setImageItems((items) => itemsFor(items, urls));
  }, [imagesKey, itemsFor]);

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    if ((imageItems.length + uploadingRef.current + acceptedFiles.length) > maxPhotos) {
      toast({
        title: "Limit erreicht",
        description: `Du kannst maximal ${maxPhotos} Bilder hochladen.`,
        variant: "destructive",
      });
      return;
    }

    if (!user) {
      // Deferred login: hold the files in memory with blob previews — they are
      // uploaded after sign-in, right before publishing (Step 5). Also persist
      // them to IndexedDB so they survive reloads and the signup email
      // round trip (blob: URLs alone do not).
      const pairs = acceptedFiles.map((file) => ({ file, url: URL.createObjectURL(file) }));
      setGuestImageFiles([...guestImageFiles, ...pairs]);
      void saveGuestImages(pairs);

      const newImageItems = pairs.map((p, index) => ({ id: `guest-${Date.now()}-${index}`, url: p.url }));
      const updatedItems = [...imageItems, ...newImageItems];
      setImageItems(updatedItems);

      const updatedUrls = updatedItems.map((item) => item.url);
      updateData({
        images: updatedUrls,
        cover_image_index: coverImageIndex < updatedUrls.length ? coverImageIndex : 0,
      });

      toast({
        title: "Bilder hinzugefügt",
        description: `${acceptedFiles.length} Bild(er) werden beim Veröffentlichen hochgeladen.`,
      });
      return;
    }

    uploadingRef.current += acceptedFiles.length;
    setIsUploading(true);
    try {
      const newUrls = await uploadListingImages(acceptedFiles, user.id);

      // Added to the photos as they are now, with the Titelbild where it is
      // now. A restore during the upload can leave less room than at the pick.
      const latest = latestRef.current;
      const added = newUrls.slice(0, Math.max(0, latest.maxPhotos - latest.images.length));
      const updatedUrls = [...latest.images, ...added];
      setImageItems((items) => itemsFor(items, updatedUrls));
      updateData({
        images: updatedUrls,
        cover_image_index: latest.coverImageIndex < updatedUrls.length ? latest.coverImageIndex : 0,
      });

      if (added.length < newUrls.length) {
        toast({
          title: "Limit erreicht",
          description: `Du kannst maximal ${latest.maxPhotos} Bilder hochladen.`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Upload erfolgreich",
          description: `${acceptedFiles.length} Bild(er) erfolgreich hochgeladen.`,
        });
      }
    } catch (error) {
      console.error("Upload failed:", error);
      toast({
        title: "Upload Fehler",
        description: "Fehler beim Hochladen der Bilder. Bitte versuche es erneut.",
        variant: "destructive",
      });
    } finally {
      uploadingRef.current -= acceptedFiles.length;
      setIsUploading(uploadingRef.current > 0);
    }
  }, [user, imageItems, maxPhotos, updateData, coverImageIndex, toast, guestImageFiles, setGuestImageFiles, itemsFor]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { "image/*": [".jpeg", ".jpg", ".png", ".webp"] },
    maxFiles: maxPhotos,
  });

  const handleRemoveImage = (indexToRemove: number) => {
    const removed = imageItems[indexToRemove];
    if (removed?.url.startsWith("blob:")) {
      setGuestImageFiles(guestImageFiles.filter((p) => p.url !== removed.url));
      URL.revokeObjectURL(removed.url);
      void removeGuestImage(removed.url);
    }

    const updatedItems = imageItems.filter((_, index) => index !== indexToRemove);
    setImageItems(updatedItems);
    
    const updatedUrls = updatedItems.map(item => item.url);
    let newCoverIndex = coverImageIndex;
    
    if (coverImageIndex === indexToRemove) {
      newCoverIndex = 0;
    } else if (coverImageIndex > indexToRemove) {
      newCoverIndex = coverImageIndex - 1;
    }

    updateData({ 
      images: updatedUrls, 
      cover_image_index: newCoverIndex 
    });
  };

  const handleSetCoverImage = (index: number) => {
    updateData({ cover_image_index: index });
  };
  
  const onReorder = (newOrder: ImageItem[]) => {
    const oldCoverUrl = imageItems[coverImageIndex]?.url;
    setImageItems(newOrder);

    const newUrls = newOrder.map(item => item.url);
    const newCoverIndex = oldCoverUrl ? newOrder.findIndex(item => item.url === oldCoverUrl) : 0;
    
    updateData({ 
      images: newUrls, 
      cover_image_index: newCoverIndex >= 0 ? newCoverIndex : 0 
    });
  };

  const handleNext = async () => {
    if (!data.images || data.images.length === 0) {
      toast({ 
        title: "Keine Bilder", 
        description: "Bitte lade mindestens ein Bild hoch.",
        variant: "destructive" 
      });
      return;
    }

    if (!user) {
      // Deferred login: previews live in wizard state; the actual upload
      // happens after sign-in at Step 5.
      nextStep();
      return;
    }

    if (!data.id && !(isGarage && !isEditingExistingListing)) {
      // Signed in without a listing row yet (a guest draft restored after
      // sign-in): writing only the photos would insert an incomplete row.
      // The photos stay in wizard state; Step 5 creates the row with them,
      // as for a guest.
      nextStep();
      return;
    }

    setIsUpdating(true);
    try {
      if (isGarage && !isEditingExistingListing) {
        const nextDraftData = {
          ...data,
          images: data.images,
          cover_image_index: data.cover_image_index || 0,
        };
        (nextDraftData as any).id = undefined;

        await persistDraft(nextDraftData);
      } else {
        const imagesPayload = {
          id: data.id,
          images: data.images,
          cover_image_index: data.cover_image_index || 0,
          ...(typeof data.deal_type === "string" ? { deal_type: data.deal_type } : {}),
        };
        const saved = await createOrUpdateListing(imagesPayload, user);
        // The row as saved now: a draft restored later keeps newer work only
        // while the row is still this version.
        if (saved) updateData(rowAlignmentAfterSave({ known: data, saved, payload: effectiveListingPayload(imagesPayload) }));
      }

      toast({
        title: "Bilder gespeichert",
        description: "Deine Bilder wurden dem Inserat hinzugefügt.",
      });
      nextStep();
    } catch (error) {
      console.error("Fehler beim Speichern der Bilder:", error);
      toast({ 
        title: "Fehler", 
        description: "Bilder konnten nicht gespeichert werden.", 
        variant: "destructive" 
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const uploadImage = async (file: File) => {
    try {
      setIsUploading(true);
      
      // Use optimized upload that generates multiple size variants
      const result = await uploadOptimizedImage(
        file,
        "listing-images",
        "",
        (progress) => {
          // setUploadProgress(progress);
        }
      );

      const newImage: ImageItem = {
        id: Math.random().toString(36).substring(7),
        url: result.mainUrl,
      };

      const updatedItems = [...imageItems, newImage];
      setImageItems(updatedItems);
      updateData({ 
        images: updatedItems.map(item => item.url), 
        cover_image_index: coverImageIndex < updatedItems.length ? coverImageIndex : 0 
      });

      toast({
        title: "Bild hochgeladen",
        description: "Das Bild wurde erfolgreich optimiert und hochgeladen.",
      });
    } catch (error) {
      console.error("Error uploading image:", error);
      toast({
        title: "Fehler",
        description: "Beim Hochladen des Bildes ist ein Fehler aufgetreten.",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="text-center">
        <h2 className="text-2xl font-light text-neutral-900 mb-2 tracking-tight">
          Bilder hochladen
        </h2>
        <p className="text-neutral-600 font-light leading-relaxed">
          Lade bis zu {maxPhotos} Bilder deines Fahrzeugs hoch
        </p>
      </div>

      <Card className="border border-neutral-200/40 shadow-sm bg-white">
        <CardContent className="p-6">
          <div
            {...getRootProps()}
            className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
              isDragActive 
                ? "border-red-400 bg-red-50" 
                : "border-neutral-300 hover:border-red-400 hover:bg-neutral-50"
            }`}
          >
            <input {...getInputProps()} />
            <div className="flex flex-col items-center gap-3 text-neutral-600">
              {isUploading ? (
                <>
                  <Loader2 className="h-12 w-12 animate-spin text-red-500" />
                  <p className="font-medium">Bilder werden hochgeladen...</p>
                </>
              ) : (
                <>
                  <UploadCloud className="h-12 w-12 text-neutral-400" />
                  <div className="space-y-1">
                    <p className="font-medium text-neutral-900">Klicke oder ziehe Bilder hierher</p>
                    <p className="text-sm font-light">PNG, JPG, WEBP bis zu 10MB pro Bild</p>
                    <p className="text-xs text-neutral-500">
                      Maximal {maxPhotos} Bilder · {imageItems.length} von {maxPhotos} hochgeladen
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>

          {imageItems.length > 0 && (
            <div className="mt-8">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-medium text-neutral-900">Deine Bilder ({imageItems.length})</h3>
                <p className="text-xs text-neutral-500 font-light">
                  Ziehe die Bilder, um die Reihenfolge zu ändern
                </p>
              </div>
              
              <Reorder.Group axis="y" values={imageItems} onReorder={onReorder} className="space-y-3">
                {imageItems.map((item, index) => (
                  <Reorder.Item 
                    key={item.id} 
                    value={item} 
                    className="bg-neutral-50 p-4 rounded-lg flex items-center gap-4 border border-neutral-200/40 hover:border-neutral-300 transition-colors"
                  >
                    <GripVertical className="h-5 w-5 text-neutral-400 cursor-grab active:cursor-grabbing" />
                    
                    <div className="relative w-20 h-14 rounded-lg overflow-hidden flex-shrink-0 border border-neutral-200">
                      <Image 
                        src={item.url} 
                        alt={`Fahrzeugbild ${index + 1}`} 
                        fill
                        className="object-cover" 
                        sizes="80px"
                      />
                      {coverImageIndex === index && (
                        <div className="absolute top-1 left-1 bg-red-500 text-white text-xs px-2 py-0.5 rounded-full font-medium">
                          Titel
                        </div>
                      )}
                    </div>
                    
                    <div className="flex-grow">
                      <p className="text-sm font-medium text-neutral-900">Bild {index + 1}</p>
                      <p className="text-xs text-neutral-500 font-light truncate">
                        {item.url.split("/").pop()}
                      </p>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      <Button
                        variant={coverImageIndex === index ? "default" : "outline"}
                        size="sm"
                        onClick={() => handleSetCoverImage(index)}
                        className={
                          coverImageIndex === index 
                            ? "bg-red-500 hover:bg-red-600 text-white" 
                            : "border-neutral-200/40 text-neutral-600 hover:bg-neutral-50"
                        }
                      >
                        {coverImageIndex === index ? "Titelbild" : "Als Titel"}
                      </Button>
                      
                      <Button 
                        variant="ghost" 
                        size="sm"
                        onClick={() => handleRemoveImage(index)}
                        className="text-neutral-500 hover:text-red-600 hover:bg-red-50"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </Reorder.Item>
                ))}
              </Reorder.Group>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Plan info */}
      <div className="bg-gradient-to-br from-neutral-50 to-red-50/30 rounded-lg p-6 border border-neutral-200/40">
        <h3 className="text-lg font-medium text-neutral-900 mb-3 tracking-tight">Bilderlimit</h3>
        <div className="flex justify-between items-center">
          <div>
            <p className="text-sm font-medium text-neutral-900">
              {data.price_plan === 'standard' ? 'Standard Plan' : 'Premium Plan'}
            </p>
            <p className="text-xs text-neutral-600 font-light">
              {maxPhotos} Bilder möglich
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold text-neutral-900">{imageItems.length}/{maxPhotos}</p>
            <p className="text-xs text-neutral-500 font-light">hochgeladen</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <div className="flex justify-between pt-6">
        <Button
          type="button"
          onClick={prevStep}
          variant="outline"
          className="px-6 py-3 bg-transparent hover:bg-neutral-50 border-neutral-200/40 text-neutral-600 rounded-lg transition-all duration-200"
        >
          <ChevronLeft className="w-4 h-4 mr-2" />
          Zurück
        </Button>
        
        <Button
          type="button"
          onClick={handleNext}
          className="px-8 py-3 bg-red-500 hover:bg-red-600 text-white"
          disabled={isUpdating}
        >
          {isUpdating ? "Speichern..." : "Weiter zur Vorschau"}
        </Button>
      </div>
    </div>
  );
}
