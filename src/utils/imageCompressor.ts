/**
 * Utilititaire de compression d'image côté client (WebP/JPEG)
 * Réduit les photos de smartphones (souvent de 5 à 15 Mo) à ~120 - 250 Ko
 * tout en préservant une netteté visuelle optimale (1280px max).
 * Accélère le téléchargement et l'affichage des vignettes de plus de 95%
 * et économise drastiquement le quota de bande passante Firebase Storage.
 */

export async function compressImageForUpload(
  file: File,
  maxDimension: number = 1280,
  quality: number = 0.82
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
        let { width, height } = img;

        // Redimensionnement proportionnel si supérieur au plafond
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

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

        const tryJpeg = () => {
          canvas.toBlob(
            (blob) => {
              if (blob) {
                resolve({ blob, mimeType: 'image/jpeg' });
              } else {
                reject(new Error('Échec de la conversion de l’image en JPEG.'));
              }
            },
            'image/jpeg',
            quality
          );
        };

        // Priorité au WebP (plus compact à qualité égale) avec fallback JPEG (jamais le fichier brut EXIF)
        try {
          canvas.toBlob(
            (blob) => {
              if (blob && blob.type === 'image/webp') {
                resolve({ blob, mimeType: 'image/webp' });
              } else {
                tryJpeg();
              }
            },
            'image/webp',
            quality
          );
        } catch {
          tryJpeg();
        }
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
