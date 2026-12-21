/**
 * Prépare et convertit une image côté client en conservant intégralement sa résolution d'origine.
 * Bloque les fichiers SVG et supprime les métadonnées EXIF/GPS par ré-encodage sur canvas
 * aux dimensions exactes (img.naturalWidth x img.naturalHeight).
 */

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // Limite Storage (10 Mo)

export async function compressImageForUpload(
  file: File,
  _maxDimension?: number,
  quality: number = 0.92
): Promise<{ blob: Blob; mimeType: string }> {
  // S19 : Bloquer le SVG côté client (risque XSS / non autorisé en Storage)
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    throw new Error('Les fichiers SVG ne sont pas autorisés. Utilisez JPEG, PNG ou WebP.');
  }

  // Si ce n'est pas une image (ex. PDF pour KYC), on retourne tel quel
  if (file.type === 'application/pdf') {
    return { blob: file, mimeType: 'application/pdf' };
  }

  const isHeic =
    file.type === 'image/heic' ||
    file.type === 'image/heif' ||
    /\.(heic|heif)$/i.test(file.name);

  if (!file.type.startsWith('image/') && !isHeic) {
    throw new Error('Format de fichier non pris en charge. Utilisez JPEG, PNG ou WebP.');
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        // Conserver exactement la résolution originale de l'image téléversée
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Traitement image indisponible sur ce navigateur.'));
          return;
        }

        // Fond blanc propre pour les éventuelles transparences PNG et suppression EXIF/GPS par ré-encodage
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(objectUrl);

        const encode = (mime: string, q: number): Promise<Blob | null> =>
          new Promise((res) => {
            try {
              canvas.toBlob((b) => res(b), mime, q);
            } catch {
              res(null);
            }
          });

        void (async () => {
          const qualitySteps = Array.from(new Set([quality, 0.85, 0.78, 0.7]));
          for (const q of qualitySteps) {
            const webpBlob = await encode('image/webp', q);
            if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size < MAX_UPLOAD_BYTES) {
              resolve({ blob: webpBlob, mimeType: 'image/webp' });
              return;
            }
            const jpegBlob = await encode('image/jpeg', q);
            if (jpegBlob && jpegBlob.size < MAX_UPLOAD_BYTES) {
              resolve({ blob: jpegBlob, mimeType: 'image/jpeg' });
              return;
            }
          }
          // Dernier essai sans réduire la résolution
          const fallback = await encode('image/jpeg', 0.65);
          if (fallback) {
            resolve({ blob: fallback, mimeType: 'image/jpeg' });
          } else {
            reject(new Error('Échec du traitement de l’image.'));
          }
        })();
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      if (isHeic) {
        reject(
          new Error(
            'Ce navigateur ne peut pas convertir ce fichier HEIC/HEIF. Sélectionnez une photo JPEG, PNG ou WebP.'
          )
        );
      } else {
        reject(new Error('Impossible de lire ce fichier image. Utilisez JPEG, PNG ou WebP.'));
      }
    };

    img.src = objectUrl;
  });
}
