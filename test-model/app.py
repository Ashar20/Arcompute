import torch
import os
from flask import Flask, request, jsonify
from flask_cors import CORS
from datasets import Dataset
from transformers import AutoTokenizer, AutoModelForCausalLM
from transformers import Trainer, TrainingArguments, DataCollatorForLanguageModeling
from peft import LoraConfig, get_peft_model

app = Flask(__name__)
CORS(app)

# Configuration
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
MODEL_NAME = "sshleifer/tiny-gpt2"   # SUPER FAST
OUTPUT = "tiny-lora-chat"
SEQ_LEN = 128
STEPS = 150      # ~3–4 minutes on M1

# Global variables for model and tokenizer
model = None
tokenizer = None
is_trained = False

def initialize_model():
    global model, tokenizer, is_trained

    tokenizer = AutoTokenizer.from_pretrained(MODEL_NAME)
    if tokenizer.pad_token is None:
        tokenizer.add_special_tokens({"pad_token": "<|pad|>"})

    model = AutoModelForCausalLM.from_pretrained(MODEL_NAME)
    model.resize_token_embeddings(len(tokenizer))

    # Check if trained model exists
    if os.path.exists(OUTPUT):
        try:
            # Load the fine-tuned model
            from peft import PeftModel
            model = PeftModel.from_pretrained(model, OUTPUT)
            is_trained = True
            print("Loaded pre-trained model")
        except:
            print("Could not load pre-trained model, will need to train")
    else:
        print("No pre-trained model found, will need to train")

    model.to(DEVICE)
    model.eval()

@app.route('/fine-tune', methods=['POST'])
def fine_tune():
    global model, tokenizer, is_trained

    try:
        # Get training data from JSON request
        request_data = request.get_json()

        if not request_data or 'data' not in request_data:
            return jsonify({"status": "error", "message": "No training data provided. Include 'data' field with array of training examples"}), 400

        training_examples = request_data['data']
        if not isinstance(training_examples, list) or len(training_examples) == 0:
            return jsonify({"status": "error", "message": "Training data must be a non-empty array of examples"}), 400

        # Validate training examples
        for i, example in enumerate(training_examples):
            if not isinstance(example, dict) or 'text' not in example:
                return jsonify({"status": "error", "message": f"Training example {i} must have a 'text' field"}), 400

        # Use provided data, repeat if needed for small datasets
        data = training_examples
        if len(data) < 10:  # If small dataset, repeat for better training
            multiplier = max(10, 100 // len(data))
            data = data * multiplier

        dataset = Dataset.from_dict({"text": [d["text"] for d in data]})

        def tok(x):
            return tokenizer(x["text"], truncation=True, max_length=SEQ_LEN, padding="max_length")

        dataset = dataset.map(tok, batched=True)

        # Setup LoRA
        lora = LoraConfig(
            r=8,
            lora_alpha=16,
            lora_dropout=0.05,
            target_modules=["c_attn", "c_proj"],
            task_type="CAUSAL_LM",
        )

        model = get_peft_model(model, lora)
        model.train()

        collator = DataCollatorForLanguageModeling(tokenizer, mlm=False)

        args = TrainingArguments(
            output_dir=OUTPUT,
            per_device_train_batch_size=1,
            gradient_accumulation_steps=4,
            max_steps=STEPS,
            learning_rate=2e-4,
            logging_steps=25,
            report_to="none",
            save_strategy="no",
        )

        trainer = Trainer(model=model, args=args, data_collator=collator, train_dataset=dataset)
        trainer.train()

        model.save_pretrained(OUTPUT)
        tokenizer.save_pretrained(OUTPUT)

        is_trained = True
        model.eval()

        return jsonify({"status": "success", "message": "Model fine-tuned successfully"})

    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@app.route('/inference', methods=['POST'])
def inference():
    global model, tokenizer, is_trained

    if not is_trained:
        return jsonify({"status": "error", "message": "Model not trained yet. Please call /fine-tune first"}), 400

    try:
        data = request.get_json()
        user_input = data.get('message', '')

        if not user_input:
            return jsonify({"status": "error", "message": "No message provided"}), 400

        # Format input like training data
        prompt = f"User: {user_input}\nAssistant:"

        inputs = tokenizer(prompt, return_tensors="pt", truncation=True, max_length=SEQ_LEN).to(DEVICE)

        with torch.no_grad():
            outputs = model.generate(
                inputs.input_ids,
                max_length=SEQ_LEN,
                num_return_sequences=1,
                temperature=0.7,
                do_sample=True,
                pad_token_id=tokenizer.pad_token_id,
                eos_token_id=tokenizer.eos_token_id,
            )

        response = tokenizer.decode(outputs[0], skip_special_tokens=True)

        # Extract just the assistant's response
        if "Assistant:" in response:
            assistant_response = response.split("Assistant:")[-1].strip()
        else:
            assistant_response = response.strip()

        return jsonify({
            "status": "success",
            "response": assistant_response,
            "full_response": response
        })

    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500

@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        "status": "healthy",
        "device": DEVICE,
        "model_loaded": model is not None,
        "is_trained": is_trained
    })

if __name__ == '__main__':
    initialize_model()
    app.run(host='0.0.0.0', port=8000, debug=False)
