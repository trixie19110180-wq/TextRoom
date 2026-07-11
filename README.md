# Six Chat

A GitHub- and Render-ready chat room app with:

- username setup
- exact six-digit room codes
- real-time messages with Socket.IO
- black/white theme toggle with black as the default
- full searchable emoji picker
- emoji reactions on messages
- replies
- safe inline formatting for `*italic*`, `**bold**`, `` `code` ``, and `~~strike~~`
- edit and delete for your own text messages
- single-choice and multiple-choice polls that can auto-end at a chosen voter count
- people drawer/sidebar so online users are always quick to find
- built-in sticker pack
- GIF URL sharing
- photo attachments sent from the main composer with optional captions
- file, image, audio, GIF, and video uploads with previews and progress feedback

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Deploy to Render

This repo includes `render.yaml`, so Render can create the web service from a Blueprint.

1. Push this folder to a GitHub repository.
2. In Render, choose **New > Blueprint**.
3. Connect the GitHub repository.
4. Deploy the `six-chat` web service.

You can also deploy it as a normal Render Web Service:

- Build command: `npm install`
- Start command: `npm start`
- Environment: `Node`

The server reads Render's `PORT` environment variable automatically.

## Production note

Uploads are stored in the local `uploads/` folder. That is simple and works for a demo, but Render instance storage is not a durable file store. For a production app, move uploads to object storage such as S3, Cloudflare R2, or Supabase Storage, then save the uploaded file URLs in a database.
