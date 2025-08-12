/**
 * Import function triggers from their respective submodules:
 *
 * const {onCall} = require("firebase-functions/v2/https");
 * const {onDocumentWritten} = require("firebase-functions/v2/firestore");
 *
 * See a full list of supported triggers at https://firebase.google.com/docs/functions
 */

/**
 * Stock Predictor App - Firebase Cloud Functions
 *
 * This file contains serverless functions for:
 * - Fetching stock data from external APIs
 * - Making stock predictions using ML models
 * - Managing user data and preferences
 * - Handling errors gracefully with user-friendly messages
 */

const functions = require('firebase-functions'); // This import is crucial for Firestore triggers
const {setGlobalOptions} = require("firebase-functions");
const {onRequest, onCall} = require("firebase-functions/v2/https");
const {onDocumentCreated, onDocumentUpdated, onDocumentWritten} = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const admin = require('firebase-admin');

// Initialize Firebase Admin SDK
admin.initializeApp();

// Set global options for cost control and performance
setGlobalOptions({
  maxInstances: 10,
  timeoutSeconds: 60,
  memory: "256MiB",
});

// Define an HTTP-triggered function called 'helloWorld'
exports.helloWorld = onRequest((request, response) => {
  logger.info("Hello logs!", {structuredData: true});
  response.send("Hello from Firebase Functions! You built a Market Intelligence App!");
});

// Database references
const db = admin.firestore();
const usersCollection = db.collection("users");
const predictionsCollection = db.collection("predictions");
const stockDataCollection = db.collection("stockData");

/**
 * Get current stock price for a given symbol
 * This function fetches real-time stock data from a free API
 */
exports.getStockPrice = onCall({
  maxInstances: 5,
  timeoutSeconds: 30,
}, async (request) => {
  try {
    // Validate user input
    const {symbol} = request.data;

    if (!symbol || typeof symbol !== "string") {
      throw new Error("Stock symbol is required and must be a string");
    }

    // Clean and validate the symbol
    const cleanSymbol = symbol.toUpperCase().trim();
    if (cleanSymbol.length === 0 || cleanSymbol.length > 10) {
      throw new Error("Invalid stock symbol format");
    }

    logger.info(`Fetching stock price for symbol: ${cleanSymbol}`);

    // Fetch stock data from a free API (using Alpha Vantage as example)
    // Note: In production, you'd want to use environment variables for API keys
    const apiKey = process.env.ALPHA_VANTAGE_API_KEY || "demo";
    const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${cleanSymbol}&apikey=${apiKey}`;

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("Failed to fetch stock data from external service");
    }

    const data = await response.json();

    // Handle API-specific error responses
    if (data["Error Message"]) {
      throw new Error(`Stock symbol "${cleanSymbol}" not found`);
    }

    if (data["Note"]) {
      throw new Error("API rate limit exceeded. Please try again later.");
    }

    const quote = data["Global Quote"];
    if (!quote || !quote["05. price"]) {
      throw new Error(`No price data available for ${cleanSymbol}`);
    }

    // Format the response
    const stockData = {
      symbol: cleanSymbol,
      price: parseFloat(quote["05. price"]),
      change: parseFloat(quote["09. change"]),
      changePercent: quote["10. change percent"],
      volume: parseInt(quote["06. volume"]),
      lastUpdated: new Date().toISOString(),
    };

    // Cache the data in Firestore for future requests
    await stockDataCollection.doc(cleanSymbol).set(stockData, {merge: true});

    logger.info(`Successfully fetched stock price for ${cleanSymbol}: $${stockData.price}`);

    return {
      success: true,
      data: stockData,
      message: `Current price for ${cleanSymbol}: $${stockData.price}`,
    };
  } catch (error) {
    // Log technical error for debugging
    logger.error("Error in getStockPrice function:", error);

    // Return user-friendly error message
    return {
      success: false,
      error: error.message || "Failed to fetch stock price. Please try again.",
      code: "STOCK_FETCH_ERROR",
    };
  }
});

/**
 * Get historical stock data for analysis
 * This function fetches historical prices for technical analysis
 */
exports.getHistoricalData = onCall({
  maxInstances: 5,
  timeoutSeconds: 45,
}, async (request) => {
  try {
    const {symbol, period = "1month"} = request.data;

    // Validate inputs
    if (!symbol || typeof symbol !== "string") {
      throw new Error("Stock symbol is required");
    }

    const validPeriods = ["1week", "1month", "3months", "6months", "1year"];
    if (!validPeriods.includes(period)) {
      throw new Error("Invalid period specified");
    }

    const cleanSymbol = symbol.toUpperCase().trim();
    logger.info(`Fetching historical data for ${cleanSymbol} over ${period}`);

    // Map periods to API parameters
    const periodMap = {
      "1week": "TIME_SERIES_DAILY",
      "1month": "TIME_SERIES_DAILY",
      "3months": "TIME_SERIES_DAILY",
      "6months": "TIME_SERIES_DAILY",
      "1year": "TIME_SERIES_DAILY",
    };

    const apiKey = process.env.ALPHA_VANTAGE_API_KEY || "demo";
    const url = `https://www.alphavantage.co/query?function=${periodMap[period]}&symbol=${cleanSymbol}&apikey=${apiKey}`;

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("Failed to fetch historical data");
    }

    const data = await response.json();

    if (data["Error Message"]) {
      throw new Error(`Historical data not available for ${cleanSymbol}`);
    }

    // Process the time series data
    const timeSeriesKey = Object.keys(data).find((key) => key.includes("Time Series"));
    if (!timeSeriesKey) {
      throw new Error("No historical data available");
    }

    const timeSeries = data[timeSeriesKey];
    const dates = Object.keys(timeSeries).sort().reverse();

    // Limit data points based on period
    const maxPoints = period === "1week" ? 7 :
                     period === "1month" ? 30 : 100;
    const limitedDates = dates.slice(0, maxPoints);

    const historicalData = limitedDates.map((date) => ({
      date,
      open: parseFloat(timeSeries[date]["1. open"]),
      high: parseFloat(timeSeries[date]["2. high"]),
      low: parseFloat(timeSeries[date]["3. low"]),
      close: parseFloat(timeSeries[date]["4. close"]),
      volume: parseInt(timeSeries[date]["5. volume"]),
    }));

    logger.info(`Successfully fetched ${historicalData.length} data points for ${cleanSymbol}`);

    return {
      success: true,
      data: {
        symbol: cleanSymbol,
        period,
        dataPoints: historicalData.length,
        historicalData,
      },
      message: `Retrieved ${historicalData.length} data points for ${cleanSymbol}`,
    };
  } catch (error) {
    logger.error("Error in getHistoricalData function:", error);

    return {
      success: false,
      error: error.message || "Failed to fetch historical data. Please try again.",
      code: "HISTORICAL_DATA_ERROR",
    };
  }
});

/**
 * Make a stock prediction using simple technical analysis
 * This is a basic example - in production you'd use more sophisticated ML models
 */
exports.makePrediction = onCall({
  maxInstances: 3,
  timeoutSeconds: 60,
}, async (request) => {
  try {
    const {symbol, predictionType = "price", timeframe = "1week"} = request.data;

    // Validate inputs
    if (!symbol || typeof symbol !== "string") {
      throw new Error("Stock symbol is required");
    }

    const validTypes = ["price", "trend", "volatility"];
    if (!validTypes.includes(predictionType)) {
      throw new Error("Invalid prediction type");
    }

    const validTimeframes = ["1day", "1week", "1month"];
    if (!validTimeframes.includes(timeframe)) {
      throw new Error("Invalid timeframe");
    }

    const cleanSymbol = symbol.toUpperCase().trim();
    logger.info(`Making ${predictionType} prediction for ${cleanSymbol} over ${timeframe}`);

    // First, get current stock data
    const currentData = await getCurrentStockData(cleanSymbol);
    if (!currentData) {
      throw new Error(`Unable to get current data for ${cleanSymbol}`);
    }

    // Simple prediction algorithm (this is where you'd integrate your ML model)
    const prediction = generateSimplePrediction(currentData, predictionType, timeframe);

    // Store the prediction
    const predictionDoc = {
      symbol: cleanSymbol,
      predictionType,
      timeframe,
      currentPrice: currentData.price,
      predictedValue: prediction.value,
      confidence: prediction.confidence,
      reasoning: prediction.reasoning,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      userId: request.auth?.uid || "anonymous",
    };

    const predictionRef = await predictionsCollection.add(predictionDoc);

    logger.info(`Prediction created with ID: ${predictionRef.id}`);

    return {
      success: true,
      data: {
        predictionId: predictionRef.id,
        ...predictionDoc,
      },
      message: `Prediction generated for ${cleanSymbol}: ${prediction.value}`,
    };
  } catch (error) {
    logger.error("Error in makePrediction function:", error);

    return {
      success: false,
      error: error.message || "Failed to generate prediction. Please try again.",
      code: "PREDICTION_ERROR",
    };
  }
});

/**
 * Get user's prediction history
 */
exports.getUserPredictions = onCall({
  maxInstances: 5,
  timeoutSeconds: 30,
}, async (request) => {
  try {
    const {userId, limit = 20} = request.data;

    if (!userId) {
      throw new Error("User ID is required");
    }

    if (limit < 1 || limit > 100) {
      throw new Error("Limit must be between 1 and 100");
    }

    logger.info(`Fetching predictions for user: ${userId}`);

    const predictionsQuery = predictionsCollection
        .where("userId", "==", userId)
        .orderBy("createdAt", "desc")
        .limit(limit);

    const snapshot = await predictionsQuery.get();

    const predictions = [];
    snapshot.forEach((doc) => {
      predictions.push({
        id: doc.id,
        ...doc.data(),
      });
    });

    logger.info(`Retrieved ${predictions.length} predictions for user ${userId}`);

    return {
      success: true,
      data: {
        predictions,
        total: predictions.length,
      },
      message: `Found ${predictions.length} predictions`,
    };
  } catch (error) {
    logger.error("Error in getUserPredictions function:", error);

    return {
      success: false,
      error: error.message || "Failed to fetch predictions. Please try again.",
      code: "PREDICTIONS_FETCH_ERROR",
    };
  }
});

/**
 * Save user preferences
 */
exports.saveUserPreferences = onCall({
  maxInstances: 5,
  timeoutSeconds: 30,
}, async (request) => {
  try {
    const {userId, preferences} = request.data;

    if (!userId) {
      throw new Error("User ID is required");
    }

    if (!preferences || typeof preferences !== "object") {
      throw new Error("Preferences object is required");
    }

    // Validate preferences structure
    const validPreferences = {
      watchlist: Array.isArray(preferences.watchlist) ? preferences.watchlist : [],
      defaultTimeframe: preferences.defaultTimeframe || "1week",
      notifications: preferences.notifications || false,
      theme: preferences.theme || "light",
    };

    logger.info(`Saving preferences for user: ${userId}`);

    await usersCollection.doc(userId).set({
      preferences: validPreferences,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});

    logger.info(`Preferences saved successfully for user ${userId}`);

    return {
      success: true,
      data: {preferences: validPreferences},
      message: "Preferences saved successfully",
    };
  } catch (error) {
    logger.error("Error in saveUserPreferences function:", error);

    return {
      success: false,
      error: error.message || "Failed to save preferences. Please try again.",
      code: "PREFERENCES_SAVE_ERROR",
    };
  }
});

/**
 * Get user preferences
 */
exports.getUserPreferences = onCall({
  maxInstances: 5,
  timeoutSeconds: 30,
}, async (request) => {
  try {
    const {userId} = request.data;

    if (!userId) {
      throw new Error("User ID is required");
    }

    logger.info(`Fetching preferences for user: ${userId}`);

    const userDoc = await usersCollection.doc(userId).get();

    if (!userDoc.exists) {
      // Return default preferences for new users
      const defaultPreferences = {
        watchlist: [],
        defaultTimeframe: "1week",
        notifications: false,
        theme: "light",
      };

      return {
        success: true,
        data: {preferences: defaultPreferences},
        message: "Using default preferences",
      };
    }

    const userData = userDoc.data();
    const preferences = userData.preferences || {
      watchlist: [],
      defaultTimeframe: "1week",
      notifications: false,
      theme: "light",
    };

    logger.info(`Retrieved preferences for user ${userId}`);

    return {
      success: true,
      data: {preferences},
      message: "Preferences retrieved successfully",
    };
  } catch (error) {
    logger.error("Error in getUserPreferences function:", error);

    return {
      success: false,
      error: error.message || "Failed to fetch preferences. Please try again.",
      code: "PREFERENCES_FETCH_ERROR",
    };
  }
});

// Helper function to get current stock data
async function getCurrentStockData(symbol) {
  try {
    // First try to get from cache
    const cachedDoc = await stockDataCollection.doc(symbol).get();
    if (cachedDoc.exists) {
      const data = cachedDoc.data();
      // Check if data is less than 5 minutes old
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      if (new Date(data.lastUpdated) > fiveMinutesAgo) {
        return data;
      }
    }

    // If not cached or stale, fetch fresh data
    const apiKey = process.env.ALPHA_VANTAGE_API_KEY || "demo";
    const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${symbol}&apikey=${apiKey}`;

    const response = await fetch(url);
    const data = await response.json();

    if (data["Error Message"] || data["Note"]) {
      return null;
    }

    const quote = data["Global Quote"];
    if (!quote || !quote["05. price"]) {
      return null;
    }

    const stockData = {
      symbol,
      price: parseFloat(quote["05. price"]),
      change: parseFloat(quote["09. change"]),
      changePercent: quote["10. change percent"],
      volume: parseInt(quote["06. volume"]),
      lastUpdated: new Date().toISOString(),
    };

    // Cache the data
    await stockDataCollection.doc(symbol).set(stockData, {merge: true});

    return stockData;
  } catch (error) {
    logger.error(`Error getting current stock data for ${symbol}:`, error);
    return null;
  }
}

// Helper function to generate simple predictions
function generateSimplePrediction(stockData, predictionType, timeframe) {
  const currentPrice = stockData.price;
  const changePercent = parseFloat(stockData.changePercent.replace("%", ""));

  const prediction = {
    value: null,
    confidence: 0.5,
    reasoning: [],
  };

  switch (predictionType) {
    case "price":
      // Simple linear projection based on current trend
      const trendMultiplier = changePercent > 0 ? 1.02 : 0.98;
      const timeframeMultiplier = timeframe === "1day" ? 1 : timeframe === "1week" ? 1.05 : 1.15;

      prediction.value = currentPrice * trendMultiplier * timeframeMultiplier;
      prediction.confidence = Math.min(0.8, 0.5 + Math.abs(changePercent) / 100);
      prediction.reasoning = [
        `Current price: $${currentPrice.toFixed(2)}`,
        `Recent change: ${changePercent > 0 ? "+" : ""}${changePercent.toFixed(2)}%`,
        `Trend-based projection for ${timeframe}`,
      ];
      break;

    case "trend":
      prediction.value = changePercent > 0 ? "bullish" : changePercent < 0 ? "bearish" : "neutral";
      prediction.confidence = Math.min(0.9, 0.6 + Math.abs(changePercent) / 50);
      prediction.reasoning = [
        `Current trend: ${changePercent > 0 ? "Upward" : changePercent < 0 ? "Downward" : "Sideways"}`,
        `Change magnitude: ${Math.abs(changePercent).toFixed(2)}%`,
      ];
      break;

    case "volatility":
      const volatilityLevel = Math.abs(changePercent) > 5 ? "high" : Math.abs(changePercent) > 2 ? "medium" : "low";
      prediction.value = volatilityLevel;
      prediction.confidence = 0.7;
      prediction.reasoning = [
        `Daily change: ${Math.abs(changePercent).toFixed(2)}%`,
        `Volatility classification based on price movement`,
      ];
      break;
  }

  return prediction;
}

// Firestore triggers for data consistency
exports.onPredictionCreated = onDocumentCreated("predictions/{predictionId}", async (event) => {
  try {
    const predictionData = event.data.data();
    logger.info(`New prediction created: ${event.params.predictionId} for ${predictionData.symbol}`);

    // You could add additional processing here, such as:
    // - Sending notifications
    // - Updating user statistics
    // - Triggering ML model retraining
  } catch (error) {
    logger.error("Error in onPredictionCreated trigger:", error);
  }
});

exports.onUserPreferencesUpdated = onDocumentUpdated("users/{userId}", async (event) => {
  try {
    logger.info(`User preferences updated: ${event.params.userId}`);

    // You could add additional processing here, such as:
    // - Updating user analytics
    // - Sending preference change notifications
  } catch (error) {
    logger.error("Error in onUserPreferencesUpdated trigger:", error);
  }
});

// Health check endpoint
exports.healthCheck = onRequest((request, response) => {
  try {
    response.json({
      status: "healthy",
      timestamp: new Date().toISOString(),
      version: "1.0.0",
      functions: [
        "getStockPrice",
        "getHistoricalData",
        "makePrediction",
        "getUserPredictions",
        "saveUserPreferences",
        "getUserPreferences",
        "ingestMarketData",
        "ingestBatchMarketData",
      ],
    });
  } catch (error) {
    logger.error("Error in health check:", error);
    response.status(500).json({
      status: "error",
      message: "Health check failed",
    });
  }
});

/**
 * Data Ingestion Function
 * This function simulates fetching new market data and writes it to Firestore
 * In a real application, this would connect to external APIs or data feeds
 */
exports.ingestMarketData = onRequest(async (request, response) => {
    logger.info("ingestMarketData function triggered!", {structuredData: true});

    try {
        // Simulate different stock symbols for variety
        const symbols = ['GOOGL', 'AAPL', 'MSFT', 'TSLA', 'AMZN'];
        const symbol = symbols[Math.floor(Math.random() * symbols.length)];
        
        // Generate realistic price ranges for each symbol
        const priceRanges = {
            'GOOGL': { min: 160, max: 180 },
            'AAPL': { min: 150, max: 170 },
            'MSFT': { min: 300, max: 350 },
            'TSLA': { min: 200, max: 250 },
            'AMZN': { min: 120, max: 140 }
        };
        
        const range = priceRanges[symbol];
        const currentPrice = (Math.random() * (range.max - range.min) + range.min).toFixed(2);
        const volume = Math.floor(Math.random() * (2000000 - 1000000 + 1)) + 1000000;
        const change = (Math.random() * 10 - 5).toFixed(2); // Random change between -5 and +5
        const changePercent = ((change / parseFloat(currentPrice)) * 100).toFixed(2);

        const data = {
            symbol: symbol,
            price: parseFloat(currentPrice),
            change: parseFloat(change),
            changePercent: `${changePercent}%`,
            volume: volume,
            lastUpdated: new Date().toISOString(),
            timestamp: admin.firestore.FieldValue.serverTimestamp()
        };

        // Write this data to the 'marketData' collection
        // It will overwrite the existing document or create it if it doesn't exist
        await db.collection('marketData').doc(symbol).set(data);
        
        // Also write to stockData collection for consistency with existing functions
        await stockDataCollection.doc(symbol).set(data);

        logger.info(`Successfully ingested new data for ${symbol}: $${currentPrice}`, {structuredData: true});
        
        response.json({
            success: true,
            message: `Market data for ${symbol} ingested successfully`,
            data: data
        });

    } catch (error) {
        logger.error("Error ingesting market data:", error, {structuredData: true});
        response.status(500).json({
            success: false,
            error: "Error ingesting market data",
            details: error.message
        });
    }
});

/**
 * Test Data Ingestion Function
 * Creates data specifically for GOOGL and TSLA to test the UI
 */
exports.testDataForUI = onRequest(async (request, response) => {
    logger.info("testDataForUI function triggered!", {structuredData: true});

    try {
        const testData = [
            {
                symbol: 'GOOGL',
                price: (Math.random() * (180 - 160) + 160).toFixed(2),
                volume: Math.floor(Math.random() * (2000000 - 1000000 + 1)) + 1000000
            },
            {
                symbol: 'TSLA',
                price: (Math.random() * (250 - 200) + 200).toFixed(2),
                volume: Math.floor(Math.random() * (2000000 - 1000000 + 1)) + 1000000
            }
        ];

        const results = [];

        for (const stock of testData) {
            const data = {
                symbol: stock.symbol,
                price: parseFloat(stock.price),
                volume: stock.volume,
                timestamp: admin.firestore.FieldValue.serverTimestamp()
            };

                    // Write to marketData collection
        await db.collection('marketData').doc(stock.symbol).set(data);
        logger.info(`Data written to marketData collection for ${stock.symbol}`, {structuredData: true});
        
        // Also write to stockData collection for consistency
        await stockDataCollection.doc(stock.symbol).set(data);
        logger.info(`Data written to stockData collection for ${stock.symbol}`, {structuredData: true});

            results.push({
                symbol: stock.symbol,
                price: stock.price,
                success: true
            });

            logger.info(`Created test data for ${stock.symbol}: $${stock.price}`, {structuredData: true});
        }

        // Verify data was written by reading it back
        const googlDoc = await db.collection('marketData').doc('GOOGL').get();
        const tslaDoc = await db.collection('marketData').doc('TSLA').get();
        
        logger.info(`GOOGL data verification: ${googlDoc.exists ? 'EXISTS' : 'MISSING'}`, {structuredData: true});
        logger.info(`TSLA data verification: ${tslaDoc.exists ? 'EXISTS' : 'MISSING'}`, {structuredData: true});
        
        response.json({
            success: true,
            message: "Test data created for GOOGL and TSLA",
            count: results.length,
            results: results,
            verification: {
                googlExists: googlDoc.exists,
                tslaExists: tslaDoc.exists
            }
        });

    } catch (error) {
        logger.error("Error creating test data:", error, {structuredData: true});
        response.status(500).json({
            success: false,
            error: "Error creating test data",
            details: error.message
        });
    }
});

/**
 * Batch Data Ingestion Function
 * Ingest data for multiple symbols at once
 */
exports.ingestBatchMarketData = onRequest(async (request, response) => {
    logger.info("ingestBatchMarketData function triggered!", {structuredData: true});

    try {
        const symbols = ['GOOGL', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'META', 'NVDA', 'NFLX'];
        const results = [];

        for (const symbol of symbols) {
            const priceRanges = {
                'GOOGL': { min: 160, max: 180 },
                'AAPL': { min: 150, max: 170 },
                'MSFT': { min: 300, max: 350 },
                'TSLA': { min: 200, max: 250 },
                'AMZN': { min: 120, max: 140 },
                'META': { min: 250, max: 300 },
                'NVDA': { min: 400, max: 500 },
                'NFLX': { min: 400, max: 450 }
            };
            
            const range = priceRanges[symbol];
            const currentPrice = (Math.random() * (range.max - range.min) + range.min).toFixed(2);
            const volume = Math.floor(Math.random() * (2000000 - 1000000 + 1)) + 1000000;
            const change = (Math.random() * 10 - 5).toFixed(2);
            const changePercent = ((change / parseFloat(currentPrice)) * 100).toFixed(2);

            const data = {
                symbol: symbol,
                price: parseFloat(currentPrice),
                change: parseFloat(change),
                changePercent: `${changePercent}%`,
                volume: volume,
                lastUpdated: new Date().toISOString(),
                timestamp: admin.firestore.FieldValue.serverTimestamp()
            };

            // Write to both collections
            await db.collection('marketData').doc(symbol).set(data);
            await stockDataCollection.doc(symbol).set(data);
            
            results.push({ symbol, price: currentPrice, success: true });
        }

        logger.info(`Successfully ingested batch data for ${symbols.length} symbols`, {structuredData: true});
        
        response.json({
            success: true,
            message: `Batch market data ingested successfully`,
            count: symbols.length,
            results: results
        });

    } catch (error) {
        logger.error("Error ingesting batch market data:", error, {structuredData: true});
        response.status(500).json({
            success: false,
            error: "Error ingesting batch market data",
            details: error.message
        });
    }
});

/**
 * Process Market Data Function
 * This function triggers whenever a document in 'marketData' is created or updated
 * It generates technical indicators and AI insights automatically
 */
exports.processMarketData = onDocumentWritten('marketData/{symbol}', async (event) => {
    const newValue = event.data.after.data(); // Get the new data after the write
    const oldValue = event.data.before.data(); // Get the old data before the write (if updating)
    const symbol = event.params.symbol; // The 'symbol' from the document ID

    logger.info(`Processing market data for ${symbol}. New price: ${newValue.price}`, {structuredData: true});

    try {
        // --- Simulate Technical Indicators Engine ---
        // A very simple RSI-like calculation for demonstration (not real RSI)
        const simulatedRSI = (newValue.price / 200) * 100; // Just a dummy calculation
        const simulatedMACD = newValue.price * 0.01 - 1; // Another dummy calculation

        const indicatorData = {
            symbol: symbol,
            RSI: parseFloat(simulatedRSI.toFixed(2)),
            MACD_line: parseFloat(simulatedMACD.toFixed(2)),
            MACD_signal: parseFloat((simulatedMACD * 0.9).toFixed(2)), // A simple signal
            timestamp: admin.firestore.FieldValue.serverTimestamp()
        };

        await db.collection('technicalIndicators').doc(`${symbol}_indicators`).set(indicatorData);
        logger.info(`Updated technical indicators for ${symbol}`, {structuredData: true});

        // --- Simulate AI Analysis & Insights ---
        let sentiment = 'neutral';
        let keyTakeaway = 'Market data updated.';

        if (newValue.price > (oldValue ? oldValue.price * 1.01 : 0)) { // If price increased by >1%
            sentiment = 'positive';
            keyTakeaway = `Strong upward momentum for ${symbol} based on price surge!`;
        } else if (newValue.price < (oldValue ? oldValue.price * 0.99 : 999999)) { // If price decreased by >1%
            sentiment = 'negative';
            keyTakeaway = `Downward pressure on ${symbol} observed from price drop.`;
        }

        const aiInsightData = {
            symbol: symbol,
            sentiment: sentiment,
            confidence: parseFloat(Math.random().toFixed(2)), // Random confidence for now
            key_takeaway: keyTakeaway,
            timestamp: admin.firestore.FieldValue.serverTimestamp()
        };

        await db.collection('aiInsights').doc(`${symbol}_AI_insight`).set(aiInsightData);
        logger.info(`Updated AI insights for ${symbol}`, {structuredData: true});

        return null; // Cloud Functions that return data usually need to return a Promise or null
    } catch (error) {
        logger.error(`Error processing market data for ${symbol}:`, error, {structuredData: true});
        throw error; // Re-throw to mark the function as failed
    }
});
