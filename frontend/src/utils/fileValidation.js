/**
 * Client-side file validation utilities for Phase 2 upload interfaces.
 */

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function getFileExtension(filename) {
  const index = filename.lastIndexOf(".");
  if (index === -1) {
    return "";
  }
  return filename.slice(index).toLowerCase();
}

/**
 * Validates newly chosen files against tool constraints.
 * Returns { acceptedFiles, errors }.
 */
export function validateSelectedFiles(incomingFiles, existingFiles, config) {
  const files = Array.from(incomingFiles || []);
  const errors = [];
  const acceptedFiles = [];

  if (files.length === 0) {
    return { acceptedFiles, errors };
  }

  const maxBytes = config.maxSizeMB * 1024 * 1024;
  const existingKeys = new Set(
    existingFiles.map((file) => `${file.name}-${file.size}-${file.lastModified}`)
  );

  const filesToInspect = config.multiple ? files : [files[0]];
  if (!config.multiple && files.length > 1) {
    errors.push(
      `${config.name} accepts one file at a time. Only "${files[0].name}" was evaluated.`
    );
  }

  for (const file of filesToInspect) {
    const extension = getFileExtension(file.name);
    if (!config.allowedExtensions.includes(extension)) {
      errors.push(
        `"${file.name}" has an unsupported format. Allowed: ${config.formatLabel}.`
      );
      continue;
    }

    if (file.size === 0) {
      errors.push(`"${file.name}" is empty (0 B) and cannot be selected.`);
      continue;
    }

    if (file.size > maxBytes) {
      errors.push(
        `"${file.name}" (${formatFileSize(file.size)}) exceeds the ${config.maxSizeMB} MB limit.`
      );
      continue;
    }

    const fileKey = `${file.name}-${file.size}-${file.lastModified}`;
    if (config.multiple && existingKeys.has(fileKey)) {
      errors.push(`"${file.name}" is already in the file list.`);
      continue;
    }

    existingKeys.add(fileKey);
    acceptedFiles.push(file);
  }

  if (config.multiple) {
    const remainingSlots = Math.max(0, config.maxFiles - existingFiles.length);
    if (acceptedFiles.length > remainingSlots) {
      errors.push(
        `You can select up to ${config.maxFiles} files for ${config.name}. Extra files were skipped.`
      );
      return {
        acceptedFiles: acceptedFiles.slice(0, remainingSlots),
        errors,
      };
    }
  }

  return { acceptedFiles, errors };
}
