# TRELLIS.2: install, connect, fine-tune

Everything here runs on a **rented Linux GPU server**, not on the dev laptop. Nothing in this folder is installed yet.

Commands come from the [TRELLIS.2 README](https://github.com/microsoft/TRELLIS.2) and the [trellis2-finetuning README](https://github.com/suvadityamuk/trellis2-finetuning), read in December 2026. Nobody has run them for this project, so check both pages again before you start.

## 1. Before renting a GPU

- [ ] NVIDIA GPU with **24 GB VRAM or more** (Microsoft tested A100 and H100), Linux, CUDA Toolkit 12.4 recommended
- [ ] Hugging Face account and access token
- [ ] Access to the gated `facebook/dinov3-vitl16-pretrain-lvd1689m`. The fine-tuning repo needs it for training. The TRELLIS.2 pages don't mention it, but request it early in case inference needs it too.
- [ ] Licence review. TRELLIS.2 and trellis2-finetuning are MIT, but nvdiffrast, nvdiffrec and DINOv3 have their own terms.
- [ ] Test photos of people who agreed to their use

## 2. Install and run the bundled example

```bash
git clone -b main https://github.com/microsoft/TRELLIS.2.git --recursive
cd TRELLIS.2
. ./setup.sh --new-env --basic --flash-attn --nvdiffrast --nvdiffrec --cumesh --o-voxel --flexgemm
conda activate trellis2
```

If the install fails, run `setup.sh` with one flag at a time. With several CUDA versions installed, first run `export CUDA_HOME=/usr/local/cuda-12.4`. If the GPU does not support flash-attn, install `xformers` and set `ATTN_BACKEND=xformers`.

Then run the image-to-3D example from the TRELLIS.2 README, which writes `sample.glb`. It calls `Trellis2ImageTo3DPipeline.from_pretrained("microsoft/TRELLIS.2-4B")`, which downloads the weights.

- [ ] The example image produces a `.glb` that opens in Blender
- [ ] One of your own full-body photos produces a `.glb`
- [ ] You noted time and peak VRAM. Microsoft reports about 3 s at 512³, 17 s at 1024³ and 60 s at 1536³ on an H100. Expect other GPUs to be slower.

**Stop and judge the result here.** The output is normally one mesh with the photo's clothes fused to the body, and no skeleton. If it cannot be dressed, fine-tuning will not fix that. See risk 1 in `docs/PROJECT_PLAN.md`.

## 3. Serve it over HTTPS

Build a small HTTP service around the pipeline that meets this contract. `apps/api/src/engines/trellis2.ts` is the client side.

**Request:** `POST <TRELLIS2_ENDPOINT_URL>` with `Authorization: Bearer <TRELLIS2_API_KEY>`

```json
{
  "jobId": "job_5f0c...",
  "image": { "mimeType": "image/jpeg", "dataBase64": "/9j/4AAQ..." },
  "output": {
    "format": "glb",
    "upAxis": "+Y",
    "units": "meters",
    "origin": "between-feet",
    "heightMeters": 1.75
  }
}
```

**Response:** `200`, sent when the model is finished

```json
{ "jobId": "job_5f0c...", "status": "succeeded", "glbBase64": "Z2xURg..." }
```

Any other status fails the job. The API shows the user the status code only, so log details on the server.

The service must:

- [ ] Check the bearer token, and accept HTTPS only
- [ ] **Rescale the mesh.** TRELLIS.2 works in a unit cube centred on the origin. Scale it to `heightMeters`, stand it on `y = 0` and make it face `+Z`, or garments will not line up.
- [ ] Reduce the export for the web. The example's 1,000,000-face target and 4096 px texture are too heavy, so start near 100,000 faces and 2048 px.
- [ ] Answer within `TRELLIS2_TIMEOUT_MS` (at most 290 s, including any cold start)
- [ ] Take one job at a time per GPU. The API sends them one by one.
- [ ] Keep no copy of the photo or model. "Delete my data" in the app does not reach this server.

## 4. Connect the app

In the repository's `.env`, then restart the API:

```ini
ENGINE_PROVIDER=trellis2
TRELLIS2_ENDPOINT_URL=https://your-gpu-host/generate
TRELLIS2_API_KEY=a-long-random-secret
TRELLIS2_TIMEOUT_MS=240000
```

With the API running, test the whole chain:

```bash
npm run smoke -- --url http://localhost:4100 --engine trellis2 --image path/to/photo.jpg --timeout 300
```

- [ ] Every check passes
- [ ] The avatar stands on the floor at a sensible size in the web viewer
- [ ] At least 20 consented photos tried, with time, cost, file size and failures noted

## 5. LoRA fine-tuning (Phase 3)

Fine-tuning adapts **geometry only**: the sparse-structure stage and the shape stage, trained as two separate runs. Textures still come from the base model.

**Dataset:** 100–200 A-pose human meshes that you have the right to train on. Any format Blender imports will work. The repo's published example used 179 shoe scans, so this size is reasonable, but results on people are unproven.

The repo provides containers and defaults to paths under `/workspace`. Set `TRELLIS2_ROOT` or pass `--trellis-root` if TRELLIS.2 is somewhere else.

```bash
git clone https://github.com/suvadityamuk/trellis2-finetuning.git
cd trellis2-finetuning

# Turn meshes into training latents. Holds back 10% of subjects for evaluation (default 5%).
python preprocess.py --meshes ./my_meshes --out ./data --holdout 0.1

# Train the two stages, one after the other.
python finetune.py --flow ss    --latents ./data --output ./results
python finetune.py --flow shape --latents ./data --output ./results
```

On a 24 GB GPU, add `--set batch_size=2 grad_accum=8` to both training commands. The defaults were used on an 80 GB A100, where 3,000 steps took 7.2 hours (`ss`) and 3.6 hours (`shape`).

> Both scripts can upload to Hugging Face with `--push-to`. Add `--private` if you use it, because body scans must not become public. `finetune.py` also logs to Trackio: pass `--no-trackio` to turn that off.

- [ ] Try the pipeline on 5–10 meshes first (`--max-objects 10`)
- [ ] Adapters appear as `results/ss_lora/adapter-<step>.safetensors` and `results/shape_lora/adapter-<step>.safetensors`
- [ ] Fine-tuned and base results compared on the held-out subjects
- [ ] Adapters loaded in the server from section 3. The app itself does not change.
