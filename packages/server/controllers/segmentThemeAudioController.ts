import type { NextFunction, Request, Response } from "express"
import multer from "multer"
import {
  resolveSegmentThemeAudioFormat,
  SEGMENT_THEME_AUDIO_MAX_BYTES,
} from "../operations/segmentThemeAudio"

const themeAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: SEGMENT_THEME_AUDIO_MAX_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (resolveSegmentThemeAudioFormat(file.mimetype, file.originalname)) {
      cb(null, true)
    } else {
      cb(new Error("Only MP3, WAV, OGG, and M4A audio files are allowed"))
    }
  },
})

export function segmentThemeAudioUploadMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  themeAudioUpload.single("audio")(req, res, (err: unknown) => {
    if (!err) return next()
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: `Audio file must be under ${SEGMENT_THEME_AUDIO_MAX_BYTES / (1024 * 1024)}MB`,
      })
      return
    }
    if (err instanceof Error && err.message.startsWith("Only MP3")) {
      res.status(415).json({ error: err.message })
      return
    }
    next(err)
  })
}
