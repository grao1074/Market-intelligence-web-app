// main.js

// Import the functions you need from the SDKs you want to use
import { initializeApp } from "firebase/app";
import { getFirestore, collection, onSnapshot, query, orderBy } from "firebase/firestore";

// Your web app's Firebase configuration (PASTE YOURS HERE if not already)
const firebaseConfig = {
  apiKey: "AIzaSyCml7q2L5aotQPPLLdByK15-94wnd0CPak",
  authDomain: "stock-predictor-afc77.firebaseapp.com",
  projectId: "stock-predictor-afc77",
  storageBucket: "stock-predictor-afc77.firebasestorage.app",
  messagingSenderId: "995270617183",
  appId: "1:995270617183:web:fafd8c0dc1aa20b4a853ea",
  measurementId: "G-NZY9C375W7"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// --- Firebase Real-time Listeners ---

document.addEventListener('DOMContentLoaded', () => {
    const statusDiv = document.getElementById('firebase-status');
    if (app) {
        statusDiv.textContent = 'Firebase is connected! Project ID: ' + firebaseConfig.projectId;
        statusDiv.style.color = 'green';

        // 1. Listener for Live Market Data (price, volume)
        onSnapshot(query(collection(db, "marketData")), (snapshot) => { // Removed orderBy to simplify if only few docs
            console.log("--- Live Market Data Updates ---");
            console.log("Number of documents:", snapshot.size);
            
            if (snapshot.empty) {
                console.log("No market data documents found. Try triggering data ingestion.");
            }
            
            snapshot.forEach((doc) => {
                const data = doc.data();
                const symbol = doc.id.toLowerCase(); // Get 'googl' or 'tsla' from doc ID
                console.log(`Processing ${symbol}:`, data);

                const priceElement = document.getElementById(`${symbol}-price`);
                if (priceElement) {
                    priceElement.textContent = data.price ? data.price.toFixed(2) : 'N/A';
                    console.log(`Updated ${symbol} price: ${data.price}`);
                } else {
                    console.log(`Price element not found for ${symbol}`);
                }

                const volumeElement = document.getElementById(`${symbol}-volume`);
                if (volumeElement) {
                    volumeElement.textContent = data.volume ? data.volume.toLocaleString() : 'N/A'; // Format volume for readability
                    console.log(`Updated ${symbol} volume: ${data.volume}`);
                } else {
                    console.log(`Volume element not found for ${symbol}`);
                }
            });
        });

        // 2. Listener for AI Insights (sentiment, key takeaway)
        onSnapshot(query(collection(db, "aiInsights")), (snapshot) => { // Removed orderBy to simplify if only few docs
            console.log("--- Live AI Insights Updates ---");
            console.log("Number of AI insights documents:", snapshot.size);
            
            if (snapshot.empty) {
                console.log("No AI insights documents found. Data processing may not have completed.");
            }
            
            snapshot.forEach((doc) => {
                const data = doc.data();
                const symbol = data.symbol ? data.symbol.toLowerCase() : doc.id.split('_')[0].toLowerCase(); // Get 'googl' or 'tsla'
                console.log(`Processing AI insights for ${symbol}:`, data);

                const sentimentElement = document.getElementById(`${symbol}-sentiment`);
                if (sentimentElement) {
                    sentimentElement.textContent = data.sentiment ? data.sentiment.replace(/_/g, ' ').toUpperCase() : 'N/A';
                    // Update class for styling
                    sentimentElement.className = `sentiment-${data.sentiment || 'neutral'}`;
                    console.log(`Updated ${symbol} sentiment: ${data.sentiment}`);
                } else {
                    console.log(`Sentiment element not found for ${symbol}`);
                }

                const takeawayElement = document.getElementById(`${symbol}-takeaway`);
                if (takeawayElement) {
                    takeawayElement.textContent = data.key_takeaway || 'No key takeaway.';
                    console.log(`Updated ${symbol} takeaway: ${data.key_takeaway}`);
                } else {
                    console.log(`Takeaway element not found for ${symbol}`);
                }
            });
        });

        // Listener for Technical Indicators (not updated in UI for now, but still listening)
        onSnapshot(query(collection(db, "technicalIndicators")), (snapshot) => {
            // console.log("--- Live Technical Indicators Updates (Console Only) ---");
            // snapshot.forEach((doc) => {
            //     console.log(doc.id, " => ", doc.data());
            // });
        });

    } else {
        statusDiv.textContent = 'Firebase failed to connect.';
        statusDiv.style.color = 'red';
    }
});
