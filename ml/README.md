# CareDesk Live — Multilingual ML Department Router (`ml/`)

This folder trains a lightweight, reproducible **Character n-gram TF-IDF + Logistic Regression** model in Google Colab to classify patient concerns across CareDesk's **6 real classes** (`Cardiology`, `Endocrinology`, `Orthopedics`, `Ophthalmology`, `General Medicine`, `Emergency`) in **English, Hinglish, Hindi, and Kannada**.

Instead of relying on an LLM prompt for department routing (or spinning up a separate Python microservice), CareDesk's Node.js server loads the exported **`dept_classifier_model.json`** weights directly and runs the exact same TF-IDF + softmax dot-product math in **`<2 ms`**.

## 4 Steps to Train & Plug Into CareDesk

1. Open [`caredesk_dept_classifier.ipynb`](./caredesk_dept_classifier.ipynb) in [Google Colab](https://colab.research.google.com/).
2. Upload [`training_data.csv`](./training_data.csv) into the Colab **Files** sidebar.
3. Click **Runtime → Run all** to generate:
   - Real **5-fold CV Accuracy & Macro-F1** metrics
   - **`confusion_matrix.png`** for your CODERED'26 evaluation report
   - **`dept_classifier_model.json`** (exact trained model weights)
4. Download **`dept_classifier_model.json`** and place it inside **`server/dept_classifier_model.json`**, then restart CareDesk (`npm run dev`).

CareDesk automatically detects the exported file on startup and switches `/api/ml/status` and every live voice turn from `rule_fallback` to **`colab_ml_model`**.
