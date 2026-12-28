# Mac to Ubuntu: IV Studio on a Mac, ComfyUI and training on an Ubuntu PC

IV Studio runs on the Mac. The GPU work (renders, 2x upscale, LoRA training) runs on an Ubuntu PC on the same network.
The Mac reaches it two ways: ComfyUI's address (HTTP, port 8188) and SSH. Everything below is typed in the Mac's Terminal
unless it says "on the PC".

The names here are the ones this setup uses: the PC is `pc1080`, its user is `aciolino`. Change them for yours.

## The machines

| | What it is | What it does |
|---|---|---|
| Mac | Apple silicon, runs IV Studio | The app, the director, and building the training set. It can't train: Fizgig trains only on CUDA or ROCm. |
| `pc1080` | Ubuntu, 2 NVIDIA cards | RTX 5060 Ti 16 GB: ComfyUI and training. RTX 3060 12 GB: the prompt writer (`llama-server`, port 8080). |
| NAS | SMB share `ai` | Models, the shared LoRA folder, ComfyUI's output. The Mac mounts it at `/Volumes/ai`, the PC at `/mnt/nas/ai`. |

## One-time setup

1. A key, so SSH never asks for a password (IV Studio runs ssh with `BatchMode`, which fails instead of prompting):

   ```
   ssh-keygen -t ed25519            # skip if you have one
   ssh-copy-id aciolino@pc1080.local
   ```

2. An alias in `~/.ssh/config` on the Mac:

   ```
   Host pc1080
     HostName pc1080.local
     User aciolino
     IdentityFile ~/.ssh/id_ed25519
   ```

3. Check it: `ssh pc1080 'hostname; nvidia-smi -L'` should print both cards without asking anything.

## IV Studio settings

Settings → ComfyUI:

- **Address:** `http://pc1080.local:8188`.
- **Start it over SSH → host:** `pc1080` (the alias). Setting it adds the **Start ComfyUI** button for a remote ComfyUI.
- **Command on that PC:** empty runs `sudo -n systemctl start comfyui.service`. That needs passwordless sudo for that one
  command. On the PC, `sudo visudo -f /etc/sudoers.d/comfyui`:
  `aciolino ALL=(root) NOPASSWD: /usr/bin/systemctl start comfyui.service`
- **Trainer on that PC:** empty looks in `~/Fizgig` (then `~/fizgig`).

Settings → Your PC → **LoRA folder on this computer:** `/Volumes/ai/models/loras`. The PC's ComfyUI lists the same folder
as `/mnt/nas/ai/models/loras` (`loras_nas` in its `extra_model_paths.yaml`), so a LoRA saved from the Mac is visible there.

## ComfyUI on the PC

It runs as a systemd service, `/etc/systemd/system/comfyui.service`: it needs `/mnt/nas/ai` mounted first, restarts on
failure after 15 s, and starts `~/ai/start-comfyui.sh`. That script pins ComfyUI to the 5060 Ti by UUID and runs
`main.py --listen 0.0.0.0 --port 8188 --output-directory /mnt/nas/ai/ComfyCallS3/comfycall/ComfyUI/output`.

```
ssh pc1080 'systemctl status comfyui.service --no-pager | head -12'    # is it up
ssh pc1080 'sudo systemctl restart comfyui.service'                    # restart
ssh pc1080 'journalctl -u comfyui.service -n 40 --no-pager'            # why it stopped
curl -s http://pc1080.local:8188/system_stats | head -c 300            # does the Mac reach it
```

ComfyUI needs about ten seconds or more after the service starts before port 8188 answers (it loads its custom nodes first).

Everyday checks:

```
ssh pc1080 'nvidia-smi --query-gpu=index,name,memory.used,memory.total,utilization.gpu --format=csv,noheader'
ssh pc1080 'nvidia-smi --query-compute-apps=pid,name,used_memory --format=csv,noheader'
ssh pc1080 'df -h ~ /mnt/nas/ai | tail -2'      # the PC's root disk filled up to 93%: watch it
```

## Models added for this setup

| What | Why | Where on the PC (under `~/ai/ComfyUI/models/`) |
|---|---|---|
| `RealESRGAN_x2plus.pth` (64 MB) | The 2x upscale in a finish. Without it: "This ComfyUI has no 2x upscaler." | `upscale_models/` |
| `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` (15.7 GB) | Fizgig's text encoder for training | `text_encoders/` |
| `minimax_h3_video_vae_fp16.safetensors` (5.2 GB) | Fizgig's video VAE for training | `vae/` |
| `minimax_h3_image_training_adapter.safetensors` (0.6 GB) | Training adapter | `loras/MiniMax H3/Training/` |

The three training files are also on the NAS in `/mnt/nas/ai/models/minimax-h3/training/`, to copy back if the PC's disk
is rebuilt. Sizes and SHA-256 are in `resources/models.json` (`train_te`, `train_video_vae`, `train_adapter`) and
`resources/cloud/cloud.json` (`esrgan_x2`). A download is only good when both match.

## Training a LoRA on the PC

Characters → pick the character → Train → **Where it trains → Another PC**. The card appears once the SSH host is set; it
shows the host, the card it will use and whether the five H3 files and the trainer are there.

What IV Studio does when you press Start:

1. Builds the dataset on the Mac (stills, clips, one `.txt` caption each) and the Fizgig commands.
2. Asks the PC's ComfyUI to unload its models, so the card is free.
3. Copies the dataset and the commands to `~/iv-studio-train/<run>/` on the PC.
4. Starts Fizgig's runner there, detached in its own session, pinned to the **biggest readable NVIDIA card** by UUID (the
   5060 Ti). Closing IV Studio doesn't stop it.
5. Reads the run's log every few seconds for progress, and the end.
6. Lists the saved checkpoints; you download the ones you want into the LoRA folder, then test and pick as usual.

Watching or stopping it from the Terminal:

```
ssh pc1080 'tail -f ~/iv-studio-train/*/train.log'
ssh pc1080 'nvidia-smi --query-compute-apps=pid,name,used_memory --format=csv,noheader'
ssh pc1080 'pkill -TERM -f "Fizgig/venv/bin/python"'          # or use Stop training in the app
```

Before the first real run:

- ComfyUI can't render on the 5060 Ti while it trains. Don't queue renders.
- Free disk: the cache, about 20 checkpoints and Fizgig's saved states live on the PC's root disk.
- Captions: **Who** goes in front of every caption, so keep it to the kind of person ("a young woman"). IV Studio now warns
  when it contains face, hair, eyes or skin words.
- Clips encode at a smaller size if less than about 14 GB of the card is free (Fizgig says so in its log). The stills,
  which carry the face, are not affected.
- Start with the **Quick** preset and **Look only**. Measured on the 5060 Ti (16 GB): H3 fits, but Fizgig's auto plan
  trains on a 4-bit base (about 9% quantization error, against about 0.17% for int8) with 40 blocks swapped. A still's step
  takes about 1.6 s and a clip's about 15 s, so 8 stills at 60 epochs is about 20 minutes, and the same set with 8 clips
  is about 2.4 hours. Test a checkpoint before committing to a long run. Forcing int8 needs more swapping than this card has.

## When something is wrong

| What you see | What it is | What to do |
|---|---|---|
| "Not running" in Settings, but `curl` answers | The Setup check is cached | Press Check again, or reopen the app |
| Only "This PC" under Where it trains | The SSH host is empty | Set it in Settings → ComfyUI, then reopen the app |
| "The trainer isn't on this PC" | "This PC" runs on the Mac | Pick **Another PC** |
| Port 8188 refuses connections, PC answers ping | `comfyui.service` is stopped | Start ComfyUI in Settings, or `ssh pc1080 'sudo systemctl start comfyui.service'` |
| `nvidia-smi`: "Unable to determine the device handle for GPU1", kernel `NVRM ... rpcSendMessage failed` | The card dropped off the bus | A reboot may not clear it: power the PC off, then on. ComfyUI is pinned to that card and won't start without it |
| "This ComfyUI has no 2x upscaler" | `RealESRGAN_x2plus.pth` is missing | Put it in `upscale_models/` (above) |
| Start over SSH says it "wants a password" | No passwordless sudo for that command | Add the sudoers line above, or change the command |

## What changed in IV Studio for this

- `src/service/comfyssh.js`: start a remote ComfyUI over SSH. Tests: `test/comfy-ssh-start.mjs`.
- `src/service/sshtrain.js` and `src/service/training.js`: training on another PC (`where: 'ssh'`). Tests: `test/ssh-training.mjs`.
- Check my PC and the MCP `scan_hardware` read the configured ComfyUI's `/system_stats`, so the remote card sets the tier,
  not the Mac's. Test: `test/hardware.mjs`.
- Characters: the **Who** warning (`whoProblem` in `src/service/loracaptions.js`). Test: `test/caption-who.mjs`.
- Projects: a clapperboard icon on each shot panel that opens the shot in Shots.
- MCP: `estimate_training` and `start_training` accept `where: 'ssh'`.

Not covered by an automated test: a real Fizgig run on the PC. The SSH path was checked end to end against a fake trainer
on the PC: the dataset and captions arrive, the card is pinned by UUID, checkpoints come back byte for byte, and Stop leaves
nothing running.
